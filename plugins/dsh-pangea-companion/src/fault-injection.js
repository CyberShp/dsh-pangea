import { missingBuildHeader } from './fault-injection-summary.js'
import { sameRegisteredPackage, registeredPackage } from './live-build-package.js'
import { currentDelivery } from './build-automation.js'
import { isRepositoryId } from './repositories/identity.js'
import { checkResults, matchCounter } from './request-evidence.js'
import { openSyncStore, prepareSync, publicationParents, verifyDelivery } from './fault-injection-sync.js'
import { pointOwnership, pointManifest, annotateMarkers, indexPointVersions, pointState, selectPointEdits } from './fault-injection-points.js'
import { historicalTask, HistoricalPoints } from './fault-injection-history.js'
import { rollbackInjection } from './fault-injection-rollback.js'
import { patchPreview, replacementPreview } from './fault-injection-preview.js'
import { repositoryOperation } from './repositories/operations.js'
import { inspectSource, readRepositorySettings, compareSnapshot, readRemoteDefaultBranch } from './repositories/git-source.js'
import { runProjectGit, redactGitMessage } from './repositories/project-git.js'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, lstat, writeFile, open, unlink, rm } from 'node:fs/promises'
import path from 'node:path'
import { writeTaskStoreFile } from './task-store.js'
import { mapRecords, newestFirst, WorkspaceSummaries } from './workspace-summaries.js'
import { caseIdentity } from './case-review-projection.js'
import { caseContentHash } from './case-review-store.js'
import { disabledHooksPath } from './repositories/git-environment.js'
import { protectedBranchReason } from './repositories/branch-policy.js'
import { injectionBudgetOverrides, resolveInjectionBudget } from './fault-injection-budget.js'
import {
  DEFAULT_INTRANET_COMMIT_REGEX, DEFAULT_REGEX_TIMEOUT_MS, extractMarkerStrings, extractRemoteHookRegex,
  isVerifiedExecution, latestBuildVerifications, normalizeBuildVariant, normalizeCommitConfig, normalizeDeliveryMode, normalizeReplaceFiles,
  resolveCommitMessage, setBacktrackingMatcherRunner, validateRawCommitMessage,
} from './fault-injection-candidates.js'
import { runInNewContext } from 'node:vm'
import { casePointIds, hasBusinessNotes, hasCaseHit, hasReviewedTrace, positiveHitCounts } from './verification-evidence.js'

setBacktrackingMatcherRunner((v8Regex, text, timeoutMs = DEFAULT_REGEX_TIMEOUT_MS) => {
  const budget = Math.max(1, Math.ceil(timeoutMs))
  try {
    return Boolean(runInNewContext('re.test(text)', { re: v8Regex, text }, { timeout: budget }))
  } catch (error) {
    if (error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out/i.test(String(error?.message || ''))) {
      throw new Error(`本地预检正则执行超过 ${budget}ms 超时护栏，已中止`)
    }
    throw error
  }
})

const REMOTE_PUSH_REJECTED_PATTERN = /(?:!\s*\[(?:(?:remote\s+)?rejected|远程拒绝|被拒绝)\]|(?:pre-receive|update)\s+hook\s+declined)/i
const isRemotePushRejected = error => REMOTE_PUSH_REJECTED_PATTERN.test(String(error?.stderr || error?.message || error || ''))

const activeStates = new Set(['preparing', 'generating'])
const activeBuildStates = new Set(['composing', 'pushing'])
const hash = value => createHash('sha256').update(value).digest('hex')
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
const serviceError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode })
const inside = (root, file) => { const r = path.relative(root, file); return r && r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r) }
const cleanError = error => {
  const message = redactGitMessage(error?.stderr || error?.message || error)
  return message.length <= 6000 ? message : `${message.slice(0, 2900)}\n…错误输出过长，中间已省略…\n${message.slice(-2900)}`
}

// Per-attempt receipts, in chronological order. The running operation and its
// record share this small buffer. Only the usual checkpoints write it to disk.
const ACTIVITY_LIMIT = 80
// Do not attach source text to the operation or its persisted activity rows.
const livePreviews = new WeakMap()
const isConflictLine = value => Number.isSafeInteger(value) && value > 0
const toolActions = new Set(['读取源码', '搜索源码', '编辑源码', '写入补丁方案', '运行工具'])
const activityMessages = new Set([
  ...toolActions,
  '准备源码副本', '检查代码基线', '检出隔离副本', '准备打桩输入', '生成补丁', '复用已有补丁',
  '执行器已启动', '续写生成结果', '修正生成结果', '整理生成结果', '预检生成结果', '保存生成结果',
  '检查打桩结果', '重新验收补丁', '检查源码副本', '检查文件属性', '核对补丁原文', '检查构建语法',
  '写入补丁', '检查补丁差异', '验收补丁', '合成补丁', '复用已合成的修改', '读取合成基线',
  '合并文件修改', '核对合成结果', '核对个人分支', '准备推送', '生成提交', '推送个人分支',
  '核对撤回范围', '核对恢复范围', '校验原始出包', '保留其他桩点', '检查个人修改', '撤回本次打桩', '撤回所选桩点', '恢复桩点',
  '远端已包含本次提交', '远端内容一致，无需推送', '个人分支已确认',
])
const activityErrors = new Set([
  '工具执行失败',
  '文件原文未唯一匹配', '文件内容无效', '该文件不支持打桩', '无法合并文件修改', '构建语法错误',
  '文件或目录不存在', '没有文件访问权限', '磁盘空间不足', '操作已停止', '未能准备源码副本',
  '生成结果未通过补丁验收', '执行器进程已退出', '执行器进程异常', '执行器连接失败', '执行器会话异常',
  '未能生成补丁', '打桩任务未完成', '推送结果待确认', '有补丁未能合入本次出包', '远端拒绝了本次推送',
  '补丁合成失败', '推送阶段未完成', '出包任务未完成',
])

function safeActivityEvent(event) {
  if (!event || !activityMessages.has(event.message) ||
      !['running', 'done', 'failed', 'stopped', 'info'].includes(event.state) ||
      !['preparing', 'generating', 'validating', 'composing', 'pushing'].includes(event.phase) ||
      typeof event.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(event.at)) return null
  const { at, phase, state, message, repo_id, path: file, error } = event
  const row = { at, phase, state, message }
  if (isRepositoryId(repo_id) && repo_id.length <= 128) row.repo_id = repo_id
  if (row.repo_id && typeof file === 'string' && file.length <= 320 && /^[\p{L}\p{N}_.+() /-]+$/u.test(file) &&
      file.split('/').every(part => part && part !== '.' && part !== '..' &&
        !/^(?:\.git|\.env|\.ssh|id_rsa|id_ed25519)(?:\.|$)|\.(?:pem|p12|key)$|^sk-[\w-]{12}/i.test(part))) row.path = file
  if (activityErrors.has(error)) row.error = error
  if (row.path && phase === 'composing' && state === 'failed' && ['合并文件修改', '合成补丁'].includes(message) &&
      row.error === '无法合并文件修改' && isConflictLine(event.conflict_line)) row.conflict_line = event.conflict_line
  return row
}

function addActivity(record, phase, state, message, repoId, file, { error, preview, conflict_line } = {}) {
  const event = safeActivityEvent({ at: new Date().toISOString(), phase, state, message, repo_id: repoId, path: file, error, conflict_line })
  if (!event) return
  if (preview && event.path) livePreviews.set(event, preview)
  const rows = record.activity ??= []
  const last = rows.at(-1)
  if (last?.state === 'running' && last.phase === phase && last.message === message &&
      last.repo_id === event.repo_id && last.path === event.path) {
    if (state !== 'running') {
      if (!preview && livePreviews.has(last)) livePreviews.set(event, livePreviews.get(last))
      rows[rows.length - 1] = event
    }
    return
  }
  // A new observation supersedes the cursor, not evidence that a prior
  // operation succeeded (e.g. overlapping executor tools).
  if (last?.state === 'running') last.state = 'info'
  rows.push(event)
  if (rows.length > ACTIVITY_LIMIT) rows.shift()
}

function activityFor(record, phase, repoId) {
  return (message, state = 'running', file, preview) => addActivity(record, phase, state, message, repoId, file, { preview })
}

function activityFailure(record, phase, error, reason, stopped = false) {
  // Report the category, never the original stderr or the text of a failed edit.
  const text = error?.message || ''
  if (stopped) reason = reason === '推送结果待确认' ? reason : '操作已停止'
  else if (error?.code === 'ENOENT') reason = '文件或目录不存在'
  else if (['EACCES', 'EPERM', 'EROFS'].includes(error?.code)) reason = '没有文件访问权限'
  else if (error?.code === 'ENOSPC') reason = '磁盘空间不足'
  else if (/^原文未唯一匹配/.test(text)) reason = '文件原文未唯一匹配'
  else if (/^(新文件已存在|替换缺少原文)/.test(text)) reason = '文件内容无效'
  else if (/^(本轮打桩)?不支持修改 LFS/.test(text)) reason = '该文件不支持打桩'
  else if (/^CMake 语法错误/.test(text)) reason = '构建语法错误'
  const last = record.activity?.at(-1)
  const current = last?.phase === phase && last.state === 'running' ? last : null
  const fallback = { preparing: '准备源码副本', generating: '生成补丁', validating: '验收补丁', composing: '合成补丁', pushing: '推送个人分支' }
  addActivity(record, phase, stopped ? 'stopped' : 'failed', current?.message || fallback[phase],
    current?.repo_id || record.failure_repository, current?.path, { error: reason, conflict_line: error?.conflict_line })
}

function projectPreview(record, rows, events) {
  // A failed lookup or a new validation must never inherit a previous patch.
  const seen = new Set()
  for (let i = events.length - 1; i >= 0 && seen.size < 3; i--) {
    const row = events[i]
    if (rows[i]?.message === '重新验收补丁') break
    if (!row?.path || !['generating', 'validating'].includes(row.phase) ||
        !['核对补丁原文', '写入补丁'].includes(row.message)) continue
    const key = row.repo_id + ':' + row.path
    if (seen.has(key)) continue
    seen.add(key)
    if (!['running', 'done', 'failed'].includes(row.state)) continue
    const current = livePreviews.get(rows[i])
    if (current) {
      row.preview = structuredClone(current)
      continue
    }
    if (row.phase !== 'validating' || row.message !== '写入补丁' || row.state !== 'done') continue
    const repo = Array.isArray(record.repositories) && record.repositories.find(item => item?.repo_id === row.repo_id)
    if (!Array.isArray(repo?.files) || !repo.files.includes(row.path)) continue
    const replay = patchPreview(row.path, repo.diff)
    if (replay && repo.diff_sha256 === hash(repo.diff)) row.preview = replay
  }
}

function projectActivity(record, operation, preview = false) {
  const rows = operation?.activity ?? record.activity
  if (Array.isArray(rows)) {
    const recent = rows.slice(-ACTIVITY_LIMIT)
    const events = recent.map(safeActivityEvent)
    if (preview) projectPreview(record, recent, events)
    record.activity = events.filter(Boolean)
    const last = record.activity.at(-1)
    if (record.status === 'interrupted' && last?.state === 'running') last.state = 'info'
  } else delete record.activity
  return record
}

export async function injectionGit(cwd, args, signal) {
  // Resolve outside the Git error mapping: a temp-file failure is not "Git missing".
  const hooksPath = await disabledHooksPath()
  try {
    const result = await runProjectGit(cwd, args, hooksPath, { signal, maxBuffer: 16 * 1024 * 1024 })
    // A blob is file content. Its trailing whitespace and final newline are part of the patch anchor.
    if (args[0] === 'cat-file' && args[1] === 'blob') return result.stdout
    return result.stdout.trimEnd()
  } catch (error) {
    if (error.code === 'ENOENT') throw serviceError('生成和推送打桩代码需要 Git，请安装 Git 或将其加入 PATH；普通分析不受影响')
    if (signal?.aborted) throw signal.reason ?? error
    const failure = serviceError(cleanError(error), 422)
    if (args[0] === 'merge-tree' && error.code === 1 && error.stdout) {
      failure.mergeConflicts = String(error.stdout).split('\0').slice(1).filter(Boolean)
    }
    throw failure
  }
}

// Host-side record of a generation checkout. Only differences from this baseline
// are attributed to the generator; anything already present right after checkout
// (local Git/LFS configuration, line-ending normalization) is not.
export async function workspaceSnapshot(git, checkout, signal) {
  const output = await git(checkout, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], signal)
  const fields = output.split('\0'), entries = []
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]
    if (!field) continue
    const status = field.slice(0, 2), file = field.slice(3)
    // Porcelain -z emits the original path of a rename/copy as a separate field.
    if (/[RC]/.test(status)) index++
    let sha256
    try {
      const target = path.join(checkout, file), stat = await lstat(target)
      sha256 = stat.isFile() ? hash(await readFile(target)) : stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : 'other'
    } catch (error) { if (error.code !== 'ENOENT') throw error; sha256 = 'missing' }
    entries.push({ status, path: file, sha256 })
  }
  return entries
}

// Absent from the baseline: untracked paths are new files, tracked paths were
// modified or deleted relative to the checked-out commit.
const entryChange = status => status.includes('?') || status.includes('A') ? 'added' : status.includes('D') ? 'deleted' : 'changed'
export function workspaceChanges(baseline = [], current = []) {
  const before = new Map(baseline.map(entry => [entry.path, entry])), after = new Map(current.map(entry => [entry.path, entry]))
  const changes = []
  for (const [file, entry] of after) {
    const previous = before.get(file)
    if (!previous || previous.status !== entry.status || previous.sha256 !== entry.sha256) changes.push({ path: file, status: entry.status, change: previous ? 'changed' : entryChange(entry.status) })
  }
  for (const [file, entry] of before) if (!after.has(file)) changes.push({ path: file, status: entry.status, change: 'reverted' })
  return changes
}
const describeChanges = changes => changes.slice(0, 8).map(item => `${item.change === 'added' ? '新增' : item.change === 'reverted' ? '还原' : item.change === 'deleted' ? '删除' : '修改'} ${JSON.stringify(item.path)}`).join('；') + (changes.length > 8 ? `；另有 ${changes.length - 8} 项` : '')

const IS_CMAKE_FILE = /(?:^|\/)CMakeLists\.txt$|\.cmake$/i

// Deterministic lexical check for CMake files: verifies balanced parentheses,
// quoted/bracketed arguments, and the top-level invariant that every command
// invocation has the form `identifier(...)` with no trailing tokens outside `)`.
export function checkCmakeSyntax(text, filePath = 'CMakeLists.txt') {
  const src = String(text ?? '')
  let i = 0, line = 1, depth = 0, openLine = 0
  const len = src.length
  const skipBracket = (startIdx) => {
    if (src[startIdx] !== '[') return -1
    let eq = 0
    let j = startIdx + 1
    while (j < len && src[j] === '=') { eq++; j++ }
    if (src[j] !== '[') return -1
    const closeToken = `]${'='.repeat(eq)}]`
    let pos = j + 1
    while (pos < len) {
      if (src.startsWith(closeToken, pos)) return pos + closeToken.length
      if (src[pos] === '\n') line++
      pos++
    }
    return -2 // unclosed bracket
  }
  while (i < len) {
    const ch = src[i]
    if (ch === '\n') { line++; i++; continue }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\uFEFF') { i++; continue }
    if (ch === '#') {
      if (src[i + 1] === '[') {
        const startLine = line
        const next = skipBracket(i + 1)
        if (next === -2) throw serviceError(`CMake 语法错误（${filePath}:${startLine}）：块注释 #[=[ 未闭合`)
        if (next > 0) { i = next; continue }
      }
      while (i < len && src[i] !== '\n') i++
      continue
    }
    if (depth === 0) {
      const cmdLine = line
      if (!/[A-Za-z_]/.test(ch)) {
        const snippet = src.slice(i, i + 24).split(/\r?\n/)[0]
        throw serviceError(`CMake 语法错误（${filePath}:${cmdLine}）：命令调用外存在非法字符「${snippet}」，请确认新增内容是否误落在闭括号之外`)
      }
      let end = i + 1
      while (end < len && /[A-Za-z0-9_]/.test(src[end])) end++
      const token = src.slice(i, end)
      let look = end
      while (look < len && (src[look] === ' ' || src[look] === '\t')) look++
      if (src[look] !== '(') {
        throw serviceError(`CMake 语法错误（${filePath}:${cmdLine}）：闭括号外存在裸标记「${token}」（缺少紧随的 "("），请将新增参数放入对应命令的括号内部`)
      }
      depth = 1
      openLine = cmdLine
      i = look + 1
      continue
    }
    if (ch === '(') { depth++; i++; continue }
    if (ch === ')') { depth--; i++; continue }
    if (ch === '"') {
      const quoteLine = line
      i++
      let closed = false
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          if (src[i + 1] === '\n') line++
          i += 2
          continue
        }
        if (src[i] === '\n') line++
        if (src[i] === '"') { closed = true; i++; break }
        i++
      }
      if (!closed) throw serviceError(`CMake 语法错误（${filePath}:${quoteLine}）：双引号字符串未闭合`)
      continue
    }
    if (ch === '[') {
      const prev = i > 0 ? src[i - 1] : ''
      if (!prev || /[\s(]/.test(prev)) {
        const bracketLine = line
        const next = skipBracket(i)
        if (next === -2) throw serviceError(`CMake 语法错误（${filePath}:${bracketLine}）：括号参数 [=[ 未闭合`)
        if (next > 0) { i = next; continue }
      }
    }
    if (ch === '\\' && i + 1 < len) {
      if (src[i + 1] === '\n') line++
      i += 2
      continue
    }
    i++
  }
  if (depth > 0) throw serviceError(`CMake 语法错误（${filePath}:${openLine}）：命令调用左括号未闭合（剩余 ${depth} 层）`)
}

async function readSafeRepoFile(root, name) {
  if (typeof name !== 'string' || !name || /[\\\x00-\x1f:]/.test(name) || path.posix.isAbsolute(name)
    || name.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) {
    throw serviceError('修改文件路径必须在所选仓库内')
  }
  const file = path.resolve(root, name)
  if (!inside(root, file)) throw serviceError('修改文件路径越出所选仓库')
  let parent = path.dirname(file)
  while (parent !== root) {
    try {
      if (!(await lstat(parent)).isDirectory() || !inside(root, await realpath(parent))) throw serviceError(`目录越界或不是普通目录：${name}`)
      break
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      parent = path.dirname(parent)
    }
  }
  try {
    if (!(await lstat(file)).isFile() || !inside(root, await realpath(file))) throw serviceError(`仅支持仓库内普通文件：${name}`)
    const bytes = await readFile(file)
    if (bytes.includes(0) || !Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)) throw serviceError(`文件不是 UTF-8 文本：${name}`)
    return bytes.toString('utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

// The agent supplies the behavior and exact replacement. The host only checks
// file boundaries and matching bytes; it never decides whether a fault is useful.
export async function applyInjectionEdits(repositoryRoot, edits, { dryRun = false, report, preview = false } = {}) {
  const root = await realpath(repositoryRoot)
  const staged = new Map()
  const writes = new Map()
  for (const edit of edits) {
    const name = edit?.path
    report?.('核对补丁原文', 'running', name)
    if (!staged.has(name)) {
      staged.set(name, await readSafeRepoFile(root, name))
    }
    const current = staged.get(name)
    if (edit.before === null) {
      if (current !== null || typeof edit.after !== 'string') throw serviceError(`新文件已存在或内容无效：${name}`)
      staged.set(name, edit.after)
    } else {
      if (typeof current !== 'string' || typeof edit.before !== 'string' || !edit.before || typeof edit.after !== 'string') throw serviceError(`替换缺少原文或新内容：${name}`)
      // Normalize only matching line endings, preserving the file's own style.
      const eol = current.includes('\r\n') ? '\r\n' : '\n'
      const before = edit.before.replace(/\r?\n/g, eol), after = edit.after.replace(/\r?\n/g, eol)
      const at = current.indexOf(before)
      if (at < 0 || current.indexOf(before, at + 1) >= 0) throw serviceError(`原文未唯一匹配：${name}；请重新生成此修改`)
      staged.set(name, current.slice(0, at) + after + current.slice(at + before.length))
    }
    const change = preview && replacementPreview(name, current ?? '', staged.get(name), dryRun)
    // Multiple sequential edits can move or supersede the first change. Wait
    // for the actual staged diff before showing that file's final write.
    if (preview && !dryRun) writes.set(name, writes.has(name) || !change ? null : { ...change, mode: 'write' })
    report?.('核对补丁原文', 'done', name, change)
  }
  for (const [name, content] of staged) {
    if (IS_CMAKE_FILE.test(name)) {
      report?.('检查构建语法', 'running', name)
      checkCmakeSyntax(content, name)
      report?.('检查构建语法', 'done', name)
    }
  }
  if (dryRun) return [...staged.keys()]
  // Validate every replacement before touching any file in this repository.
  for (const [name, content] of staged) {
    report?.('写入补丁', 'running', name, writes.get(name))
    const file = path.join(root, name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, content, 'utf8')
    report?.('写入补丁', 'done', name)
  }
  return [...staged.keys()]
}

async function cloneIsolatedCheckout(git, workDir, sourcePath, checkout, signal) {
  await rm(checkout, { recursive: true, force: true })
  await mkdir(path.dirname(checkout), { recursive: true })
  try {
    await git(workDir, ['clone', '--shared', '--no-checkout', '--', sourcePath, checkout], signal)
    return
  } catch (error) {
    if (signal?.aborted) throw error
    await rm(checkout, { recursive: true, force: true })
    await mkdir(path.dirname(checkout), { recursive: true })
  }
  await git(workDir, ['clone', '--no-hardlinks', '--no-checkout', '--', sourcePath, checkout], signal)
}

function applyFileEditsToText(filePath, initialText, edits) {
  let current = initialText
  for (const edit of edits) {
    if (edit.before === null) {
      if (current !== null || typeof edit.after !== 'string') throw serviceError(`新文件已存在或内容无效：${filePath}`)
      current = edit.after
    } else {
      if (typeof current !== 'string' || typeof edit.before !== 'string' || !edit.before || typeof edit.after !== 'string') throw serviceError(`替换缺少原文或新内容：${filePath}`)
      const eol = current.includes('\r\n') ? '\r\n' : '\n'
      const before = edit.before.replace(/\r?\n/g, eol), after = edit.after.replace(/\r?\n/g, eol)
      const at = current.indexOf(before)
      if (at < 0 || current.indexOf(before, at + 1) >= 0) throw serviceError(`原文未唯一匹配：${filePath}；请重新生成此修改`)
      current = current.slice(0, at) + after + current.slice(at + before.length)
    }
  }
  return current
}

function extractAddedLines(base, side) {
  let bi = 0
  const added = []
  for (const line of side) {
    if (bi < base.length && line === base[bi]) bi++
    else added.push(line)
  }
  return bi === base.length ? added : null
}

// Resolve pure adjacent-line append conflicts in CMake lists (e.g. two tasks each
// adding a new stub .c entry right before the same closing parenthesis). Uses
// --diff3 output and only resolves when every base line is preserved in exact
// order and every newly inserted line is a plain list entry (never a command call).
function resolveCmakeAppendConflict(conflictText) {
  const eol = conflictText.includes('\r\n') ? '\r\n' : '\n'
  const lines = conflictText.split(/\r?\n/)
  const out = []
  let i = 0
  while (i < lines.length) {
    if (!lines[i].startsWith('<<<<<<<')) { out.push(lines[i++]); continue }
    i++
    const ours = [], base = [], theirs = []
    let section = 'ours', sawBase = false, sawMid = false, sawEnd = false
    while (i < lines.length) {
      if (lines[i].startsWith('|||||||')) { section = 'base'; sawBase = true; i++; continue }
      if (lines[i].startsWith('=======')) { section = 'theirs'; sawMid = true; i++; continue }
      if (lines[i].startsWith('>>>>>>>')) { sawEnd = true; i++; break }
      if (section === 'ours') ours.push(lines[i])
      else if (section === 'base') base.push(lines[i])
      else theirs.push(lines[i])
      i++
    }
    if (!sawBase || !sawMid || !sawEnd || !ours.length || !theirs.length) return null
    const oursAdded = extractAddedLines(base, ours)
    const theirsAdded = extractAddedLines(base, theirs)
    if (!oursAdded || !theirsAdded || !oursAdded.length || !theirsAdded.length) return null
    const isPlainListItem = line => { const t = line.trim(); return t.length > 0 && !/[()#]/.test(t) }
    if (!oursAdded.every(isPlainListItem) || !theirsAdded.every(isPlainListItem)) return null
    const merged = [...ours]
    for (const line of theirsAdded) {
      if (!merged.includes(line)) {
        const closingIdx = base.length ? merged.lastIndexOf(base[base.length - 1]) : -1
        if (closingIdx >= 0) merged.splice(closingIdx, 0, line)
        else merged.push(line)
      }
    }
    out.push(...merged)
  }
  return out.join(eol)
}

// Count lines in Git's merged output, not either input. Only accept complete
// diff3 blocks bearing our own labels, with no pre-existing marker lines.
function firstConflictLine(merged, inputs) {
  const marker = /^[ \t]*(?:<{7}|\|{7}|={7}|>{7})/m
  if (inputs.some(text => marker.test(text))) return
  const labels = ['<<<<<<< current', '||||||| base', '=======', '>>>>>>> incoming']
  let first, next = 0
  for (const [index, line] of merged.split(/\r?\n/).entries()) {
    if (!marker.test(line)) continue
    if (line !== labels[next]) return
    first ??= index + 1
    next = (next + 1) % labels.length
  }
  if (next === 0) return first
}

async function mergeFileContent(git, checkout, tmpDir, filePath, { baseContent, oursContent, theirsContent }, signal) {
  if (baseContent === null) {
    if (oursContent === null) return theirsContent
    if (oursContent === theirsContent) return oursContent
    throw serviceError(`多任务新增同名文件且内容冲突：${filePath}`)
  }
  if (oursContent === baseContent) return theirsContent
  if (theirsContent === baseContent) return oursContent
  if (oursContent === theirsContent) return oursContent
  await mkdir(tmpDir, { recursive: true })
  const token = randomUUID()
  const scratchFile = path.join(tmpDir, `${token}.merged`)
  const baseFile = path.join(tmpDir, `${token}.base`)
  const theirsFile = path.join(tmpDir, `${token}.theirs`)
  try {
    await writeFile(scratchFile, oursContent, 'utf8')
    await writeFile(baseFile, baseContent, 'utf8')
    await writeFile(theirsFile, theirsContent, 'utf8')
    let cleanMerge = false
    try {
      await git(checkout, ['merge-file', '--diff3', '-L', 'current', '-L', 'base', '-L', 'incoming', scratchFile, baseFile, theirsFile], signal)
      cleanMerge = true
    } catch (error) {
      if (signal?.aborted) throw error
    }
    const mergedText = await readFile(scratchFile, 'utf8')
    if (cleanMerge && !mergedText.includes('<<<<<<<')) {
      if (IS_CMAKE_FILE.test(filePath)) checkCmakeSyntax(mergedText, filePath)
      return mergedText
    }
    if (IS_CMAKE_FILE.test(filePath) && mergedText.includes('<<<<<<<')) {
      const resolved = resolveCmakeAppendConflict(mergedText)
      if (resolved !== null) {
        checkCmakeSyntax(resolved, filePath)
        return resolved
      }
    }
    const error = serviceError(`多任务三方合并发生行级冲突：${filePath}；请调整所选任务组合或合并后重新生成`)
    if (!cleanMerge) error.conflict_line = firstConflictLine(mergedText, [baseContent, oursContent, theirsContent])
    throw error
  } finally {
    await Promise.all([scratchFile, baseFile, theirsFile].map(f => rm(f, { force: true }).catch(() => {})))
  }
}

// Replace every repeated value >= 80 chars with a pointer to its first occurrence.
// Lossless: the first copy is kept verbatim and each repeat names where it is.
const REPEAT_MIN_LENGTH = 80
export function dedupeRepeatedValues(root) {
  const seen = new Map()
  const visit = (node, at) => {
    const key = typeof node === 'string' ? `s:${node}` : node && typeof node === 'object' ? `j:${JSON.stringify(node)}` : null
    if (key && key.length - 2 >= REPEAT_MIN_LENGTH) {
      if (seen.has(key)) return { $same_as: seen.get(key) }
      seen.set(key, at)
    }
    if (Array.isArray(node)) return node.map((item, index) => visit(item, `${at}[${index}]`))
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([name, value]) => [name, visit(value, `${at}.${name}`)]))
    return node
  }
  return visit(root, '$')
}

const posixPath = value => typeof value === 'string' ? value.replaceAll('\\', '/') : value

function stringIds(values) {
  const result = []
  for (const item of Array.isArray(values) ? values : []) {
    if (typeof item === 'string' && item.trim()) result.push(item.trim())
    else if (item && typeof item === 'object') {
      const candidate = item.coverage_id ?? item.gap_id ?? item.risk_id ?? item.flow_id ?? item.id
      if (typeof candidate === 'string' && candidate.trim()) result.push(candidate.trim())
    }
  }
  return result
}

export function extractAnalysisContext(run, selectedCases = []) {
  const details = run?.details ?? {}
  // The workbench resolves links before handing cases to the worker. Bare
  // historical aliases are only meaningful inside their declaring unit.
  const riskIds = new Set(), coverageIds = new Set()
  const linkedFlows = new Set(), selectedIds = new Set(), localFlows = new Set(), localCases = new Set()
  const scoped = (unit, id) => JSON.stringify([unit ?? null, id])
  const references = value => Array.isArray(value) ? value : value == null ? [] : [value]
  for (const item of selectedCases) {
    const body = item?.source_record?.body ?? {}
    const unit = item?.unit_id ?? body?.unit_id
    for (const id of [item?.projection_id, item?.test_case_id, item?.case_key]) {
      if (typeof id === 'string' && id) selectedIds.add(id)
    }
    for (const id of [item?.case_key, item?.case_id, item?.test_case_id, item?.display_id, item?.source_record?.record_id, body?.case_id]) {
      if (typeof id === 'string' && id) localCases.add(scoped(unit, id))
    }
    for (const id of [...stringIds(item?.linked_risk_ids), ...stringIds(item?.risk_refs), ...stringIds(body?.risk_refs), ...stringIds(body?.linked_risk_ids)]) riskIds.add(id)
    for (const id of [...stringIds(item?.coverage_refs), ...stringIds(item?.linked_gap_ids), ...stringIds(body?.coverage_refs), ...stringIds(body?.linked_gap_ids)]) coverageIds.add(id)
    if (Array.isArray(item?.linked_flow_ids)) {
      for (const id of item.linked_flow_ids) {
        if (typeof id !== 'string' || !id) continue
        if (id.includes('/')) linkedFlows.add(id)
        else localFlows.add(scoped(unit, id))
      }
    } else {
      for (const ref of [...references(item?.flow_refs), ...references(body?.flow_refs)]) {
        const id = typeof ref === 'string' ? ref : ref?.flow_id ?? ref?.record_id ?? ref?.id
        if (typeof id !== 'string' || !id) continue
        localFlows.add(scoped(ref?.unit_id ?? unit, id))
        if (id.includes('/')) linkedFlows.add(id)
      }
    }
  }
  const risks = (Array.isArray(details.risks) ? details.risks : [])
    .filter(r => r?.risk_id && riskIds.has(r.risk_id))
    .slice(0, 16)
    .map(r => ({
      risk_id: r.risk_id,
      title: r.title ?? '',
      trigger: r.trigger ?? r.reproduction ?? '',
      system_result: r.system_result ?? r.system_outcome ?? '',
      external_observation: r.external_observation ?? r.observation ?? '',
      ...(Array.isArray(r.source_evidence) && r.source_evidence.length ? { source_evidence: r.source_evidence } : {}),
      evidence: (Array.isArray(r.evidence) ? r.evidence : []).slice(0, 10).map(e => ({
        location: e?.location ?? '',
        observation: e?.observation ?? e?.narrative ?? '',
      })).filter(e => e.location || e.observation),
    }))
  const rawGaps = Array.isArray(details.coverage_gaps) ? details.coverage_gaps : (Array.isArray(run?.coverage?.gaps) ? run.coverage.gaps : [])
  const coverage_gaps = rawGaps
    .filter(g => (g?.coverage_id && coverageIds.has(g.coverage_id)) || (g?.gap_id && coverageIds.has(g.gap_id)))
    .slice(0, 20)
    .map(g => ({
      coverage_id: g.coverage_id ?? g.gap_id,
      repo_id: g.repo_id ?? null,
      path: g.path ?? g.file ?? '',
      symbol: g.symbol ?? g.function_name ?? '',
      line: g.line ?? g.lines ?? g.line_range ?? null,
      summary: g.summary ?? g.description ?? g.reason ?? '',
      ...(Array.isArray(g.source_evidence) && g.source_evidence.length ? { source_evidence: g.source_evidence } : {}),
    }))
  const flows = (Array.isArray(details.business_flows) ? details.business_flows : [])
    .filter(f => {
      if (!f) return false
      if (linkedFlows.has(f.projection_id ?? f.flow_id)) return true
      if ([f.flow_id, f.logical_flow_id, f.display_id, f.source_record?.record_id].some(id => localFlows.has(scoped(f.unit_id, id)))) return true
      return Array.isArray(f.paths) && f.paths.some(path => {
        const ids = Array.isArray(path?.linked_test_case_ids) ? path.linked_test_case_ids : references(path?.case_ids)
        return ids.some(ref => {
          const id = typeof ref === 'string' ? ref : ref?.case_id ?? ref?.record_id
          return typeof id === 'string' && (localCases.has(scoped(ref?.unit_id ?? f.unit_id, id)) || (id.includes('/') && selectedIds.has(id)))
        })
      })
    })
    .slice(0, 8)
    .map(f => ({
      flow_id: f.flow_id ?? '',
      title: f.title ?? '',
      paths: (Array.isArray(f.paths) ? f.paths : []).slice(0, 8).map(p => ({
        path_id: p?.path_id ?? '',
        title: p?.title ?? '',
        node_ids: Array.isArray(p?.node_ids) ? p.node_ids : [],
      })),
    }))
  if (!risks.length && !coverage_gaps.length && !flows.length) return null
  return {
    ...(risks.length ? { risks } : {}),
    ...(coverage_gaps.length ? { coverage_gaps } : {}),
    ...(flows.length ? { flows } : {}),
  }
}

const SOURCE_EXT = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/i
const TEST_DIR_NAME = /^(?:tests?|ut|llt|unittests?|unit_tests?)$/i
const TEST_FILE_NAME = /(?:^|_|-)(?:test|tests|ut|llt)\.(?:c|cc|cpp|cxx)$|test.*\.(?:cc|cpp|cxx)$/i
const MACRO_LINE = /^\s*#\s*(?:if|ifdef|ifndef|elif|define)\b.*\b\w*(?:SIMU|FAULT|INJECT|MOCK|STUB|ASAN|SANITIZE|TIMEOUT)\w*/i
const FAULT_DEF_TOKEN = /(?:(?:^|[\s"'(])-D|(?<![-\w]))([A-Za-z_][A-Za-z0-9_]*(?:SIMU|FAULT|INJECT|MOCK|STUB)[A-Za-z0-9_]*)\b/g
const DIAG_DIR_NAME = /^(?:diag(?:nose|nostics?)?|dbg|debug|cli|cmds?|dfx|maint|pgd)$/i
const DIAG_FILE_NAME = /(?:^|[_-])(?:diag(?:nose)?|dbg|debug|cli|cmd|dfx|pgd)(?:[_.-]|\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$)/i
const DIAG_HOOK_LINE = /^\s*(?!\/\/|\/\*|\*|#\s*include\b).*\b(?:\w*(?:diagnose|diag_cmd|dbg_cmd|debug_cmd|pgd_cmd)\w*\s*(?:\(|\[|=)|(?:DIAG|DBG|CLI|PGD)_[A-Z0-9_]*(?:CMD|REG)[A-Z0-9_]*\s*\(|\w*(?:reg|register)_[A-Za-z0-9_]*(?:diag|dbg|cmd|cli|pgd)\w*\s*\()/i
const INLINE_REPO_LOC = /(?<![A-Za-z0-9_./-])(?:[A-Za-z0-9_.-]+:)?[A-Za-z0-9_./-]+\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)(?::\d+(?:-\d+)?)?/g

function parseRepoLocationSpec(raw, repoId) {
  if (typeof raw !== 'string') return null
  let text = raw.trim()
  if (!text) return null
  const firstColon = text.indexOf(':')
  if (firstColon > 0 && !text.slice(0, firstColon).includes('/') && !text.slice(0, firstColon).includes('\\')) {
    const prefix = text.slice(0, firstColon)
    if (prefix !== repoId && !/\.[A-Za-z0-9]+$/.test(prefix)) return null
    if (prefix === repoId) text = text.slice(firstColon + 1)
  }
  const rangeMatch = text.match(/:(\d+)(?:-(\d+))?(?::.*)?$/)
  const start = rangeMatch ? Number(rangeMatch[1]) : null
  const end = rangeMatch ? Number(rangeMatch[2] || rangeMatch[1]) : null
  text = text.replace(/:\d+(?:-\d+)?(?::.*)?$/, '').replaceAll('\\', '/').replace(/^\.\/+/, '')
  if (!text || text.startsWith('/') || text.split('/').some(part => !part || part === '.' || part === '..')) return null
  return { path: text, start: start && start > 0 ? start : null, end: end && end >= (start || 1) ? end : start }
}

function parseRepoLocation(raw, repoId) {
  return parseRepoLocationSpec(raw, repoId)?.path ?? null
}

const C_CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'typeof', 'alignof', 'defined', 'catch', 'TEST', 'TEST_F', 'TEST_P'])

function extractCleanSymbol(raw) {
  if (typeof raw !== 'string') return null
  const stripped = raw.trim().replace(/\s*\([^)]*\).*$/, '')
  const match = stripped.match(/([A-Za-z_][A-Za-z0-9_]{2,})$/)
  return match && !C_CONTROL_KEYWORDS.has(match[1]) ? match[1] : null
}

export function collectTargetEvidenceSpecs(repoId, cases = [], analysisContext = null) {
  const paths = new Set(), rangesByPath = new Map(), symbols = new Set()
  const addRange = (relPath, start, end) => {
    if (!relPath) return
    paths.add(relPath)
    if (!Number.isInteger(start) || start <= 0) return
    const finish = Number.isInteger(end) && end >= start ? end : start
    if (!rangesByPath.has(relPath)) rangesByPath.set(relPath, [])
    rangesByPath.get(relPath).push([start, finish])
  }
  const add = value => {
    const spec = parseRepoLocationSpec(value, repoId)
    if (spec) addRange(spec.path, spec.start, spec.end)
  }
  const addSym = value => {
    const sym = extractCleanSymbol(value)
    if (sym) symbols.add(sym)
  }
  for (const item of cases) {
    const body = item?.source_record?.body ?? {}
    for (const ref of [...(Array.isArray(item?.source_evidence) ? item.source_evidence : []), ...(Array.isArray(body?.source_evidence) ? body.source_evidence : [])]) add(ref)
    for (const ev of Array.isArray(item?.evidence) ? item.evidence : []) add(ev?.location)
    const points = item?.instrumentation?.points ?? body?.instrumentation?.points ?? []
    for (const pt of Array.isArray(points) ? points : []) {
      if (!pt?.repo_id || pt.repo_id === repoId) {
        add(pt?.path)
        addSym(pt?.symbol)
        for (const hint of [pt?.enable, pt?.trigger, pt?.disable]) {
          if (typeof hint !== 'string') continue
          for (const m of hint.matchAll(INLINE_REPO_LOC)) add(m[0])
        }
      }
    }
  }
  for (const risk of analysisContext?.risks ?? []) {
    for (const ref of Array.isArray(risk?.source_evidence) ? risk.source_evidence : []) add(ref)
    for (const ev of risk.evidence ?? []) add(ev?.location)
  }
  for (const gap of analysisContext?.coverage_gaps ?? []) {
    for (const ref of Array.isArray(gap?.source_evidence) ? gap.source_evidence : []) add(ref)
    if (!gap.repo_id || gap.repo_id === repoId) {
      const rel = parseRepoLocation(gap.path, repoId)
      const lineText = gap.line != null ? String(gap.line).trim() : ''
      const m = lineText.match(/^(\d+)(?:-(\d+))?$/)
      addRange(rel, m ? Number(m[1]) : null, m ? Number(m[2] || m[1]) : null)
      addSym(gap.symbol)
    }
  }
  return { paths: [...paths], rangesByPath, symbols: [...symbols] }
}

export function collectTargetSourcePaths(repoId, cases = [], analysisContext = null) {
  return collectTargetEvidenceSpecs(repoId, cases, analysisContext).paths
}

function mergeLineWindows(rawRanges, totalLines, padBefore = 8, padAfter = 18) {
  if (!Array.isArray(rawRanges) || !rawRanges.length) {
    return totalLines <= 120 ? [[1, Math.min(totalLines, 80)]] : []
  }
  const expanded = rawRanges
    .map(([s, e]) => [Math.max(1, s - padBefore), Math.min(totalLines, Math.max(s, e) + padAfter)])
    .filter(([s, e]) => s <= e)
    .sort((a, b) => a[0] - b[0])
  const merged = []
  for (const [s, e] of expanded) {
    const prev = merged.at(-1)
    if (prev && s <= prev[1] + 4) prev[1] = Math.max(prev[1], e)
    else merged.push([s, e])
  }
  return merged.slice(0, 3)
}

async function readBoundedText(root, relPath, maxBytes = 262144) {
  const full = path.resolve(root, relPath)
  if (full !== root && !inside(root, full)) return null
  try {
    const st = await lstat(full)
    if (!st.isFile() || st.size > maxBytes) return null
    return await readFile(full, 'utf8')
  } catch { return null }
}

export async function inspectRepositoryHarness(repositoryRoot, repoId, targetPaths = [], rangesByPath = new Map(), hintSymbols = []) {
  const root = await realpath(repositoryRoot)
  const moduleFiles = [], conditionalMacros = [], diagnoseHooks = [], diagnoseSnippets = [], cmakeRules = [], testDirectories = [], targetSnippets = [], existingSymbolTests = []
  let sampleTestSnippet = null
  const targetSymbols = new Set((Array.isArray(hintSymbols) ? hintSymbols : []).map(extractCleanSymbol).filter(Boolean))
  const seenMacroLocs = new Set(), seenDiagLocs = new Set(), candidateDirs = new Set(['.']), moduleDirs = new Set(), diagParentDirs = new Set()
  for (const rel of targetPaths.slice(0, 8)) {
    let dir = path.posix.dirname(rel)
    if (dir && dir !== '.') moduleDirs.add(dir)
    let hops = 0
    while (dir && dir !== '.') {
      candidateDirs.add(dir)
      if (hops < 3) diagParentDirs.add(dir)
      hops += 1
      const parent = path.posix.dirname(dir)
      dir = parent === dir ? '.' : parent
    }
    if (hops <= 2) diagParentDirs.add('.')
  }
  const moduleSourceTexts = [], diagExtraTexts = [], loadedRels = new Set()
  const pushText = (list, rel, text) => {
    if (!text || loadedRels.has(rel)) return
    loadedRels.add(rel)
    list.push({ rel, text })
  }
  for (const dir of [...moduleDirs].slice(0, 4)) {
    const fullDir = path.resolve(root, dir)
    if (!inside(root, fullDir)) continue
    let entries = []
    try { entries = await readdir(fullDir, { withFileTypes: true }) } catch { continue }
    const files = entries.filter(e => e.isFile() && SOURCE_EXT.test(e.name)).map(e => e.name).sort()
    if (files.length) moduleFiles.push({ directory: dir, files: files.slice(0, 25) })
    const parentDir = path.posix.dirname(dir)
    for (const incName of ['include', 'inc']) {
      const incRel = parentDir && parentDir !== '.' ? `${parentDir}/${incName}` : incName
      try {
        const incFull = path.resolve(root, incRel)
        if (inside(root, incFull)) {
          const incEntries = await readdir(incFull, { withFileTypes: true })
          for (const entry of incEntries.filter(e => e.isFile() && SOURCE_EXT.test(e.name)).slice(0, 10)) {
            const rel = `${incRel}/${entry.name}`
            pushText(moduleSourceTexts, rel, await readBoundedText(root, rel))
          }
        }
      } catch {}
    }
    for (const name of files.slice(0, 16)) {
      const rel = `${dir}/${name}`
      pushText(moduleSourceTexts, rel, await readBoundedText(root, rel))
    }
  }
  for (const rel of targetPaths.slice(0, 8)) {
    if (!loadedRels.has(rel)) {
      const text = await readBoundedText(root, rel)
      if (text) { loadedRels.add(rel); moduleSourceTexts.unshift({ rel, text }) }
    }
  }
  // Probe module-ancestor and sibling diag/dbg/cli/dfx/pgd directories so diagnose command shells
  // living outside target `src/` (e.g. `mod/dbg/`, `mod/diagnose/`, `mod/cli/`) are fed directly.
  const seenDiagSubdirs = new Set()
  for (const pDir of [...diagParentDirs].slice(0, 6)) {
    const fullPDir = pDir === '.' ? root : path.resolve(root, pDir)
    if (pDir !== '.' && !inside(root, fullPDir)) continue
    let entries = []
    try { entries = await readdir(fullPDir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries.filter(e => e.isFile() && SOURCE_EXT.test(e.name) && DIAG_FILE_NAME.test(e.name)).slice(0, 8)) {
      const rel = pDir === '.' ? entry.name : `${pDir}/${entry.name}`
      pushText(diagExtraTexts, rel, await readBoundedText(root, rel))
    }
    for (const sub of entries.filter(e => e.isDirectory() && !e.name.startsWith('.') && DIAG_DIR_NAME.test(e.name))) {
      if (seenDiagSubdirs.size >= 6) break
      const subRel = pDir === '.' ? sub.name : `${pDir}/${sub.name}`
      if (seenDiagSubdirs.has(subRel)) continue
      seenDiagSubdirs.add(subRel)
      const fullSub = path.resolve(root, subRel)
      if (!inside(root, fullSub)) continue
      let subEntries = []
      try { subEntries = await readdir(fullSub, { withFileTypes: true }) } catch { continue }
      for (const f of subEntries.filter(e => e.isFile() && SOURCE_EXT.test(e.name)).map(e => e.name).sort().slice(0, 10)) {
        const rel = `${subRel}/${f}`
        pushText(diagExtraTexts, rel, await readBoundedText(root, rel))
      }
    }
  }
  let snippetLinesBudget = 140
  for (const rel of targetPaths.slice(0, 4)) {
    const found = moduleSourceTexts.find(item => item.rel === rel) || diagExtraTexts.find(item => item.rel === rel)
    if (!found?.text) continue
    const lines = found.text.split(/\r?\n/)
    const rawRanges = rangesByPath instanceof Map ? rangesByPath.get(rel) : null
    const scanWindows = mergeLineWindows(rawRanges, lines.length, 36, 12)
    for (const [scanStart, scanEnd] of scanWindows) {
      for (let idx = scanStart - 1; idx < scanEnd && targetSymbols.size < 10; idx++) {
        const line = lines[idx]
        if (!line || /^\s*(?:#|\/\/|\/\*|\*)/.test(line)) continue
        const fnMatch = line.match(/^(?:[A-Za-z_][\w\s*:]*?\s+\**)([A-Za-z_][A-Za-z0-9_]{2,})\s*\(/)
        if (!fnMatch || C_CONTROL_KEYWORDS.has(fnMatch[1])) continue
        const headSlice = lines.slice(idx, Math.min(lines.length, idx + 4)).join(' ')
        const braceIdx = headSlice.indexOf('{'), semiIdx = headSlice.indexOf(';')
        if (braceIdx >= 0 && (semiIdx < 0 || braceIdx < semiIdx)) targetSymbols.add(fnMatch[1])
      }
    }
    if (snippetLinesBudget <= 0) continue
    const windows = mergeLineWindows(rawRanges, lines.length)
    for (const [start, rawEnd] of windows) {
      if (snippetLinesBudget <= 0) break
      const end = Math.min(rawEnd, start + snippetLinesBudget - 1, start + 69)
      const numbered = lines.slice(start - 1, end).map((line, idx) => `${start + idx}: ${line.slice(0, 220)}`).join('\n')
      targetSnippets.push({ path: rel, start_line: start, end_line: end, total_lines: lines.length, content: numbered })
      snippetLinesBudget -= (end - start + 1)
    }
  }
  const diagLinesByRel = new Map()
  for (const { rel, text } of moduleSourceTexts) {
    const lines = text.split(/\r?\n/)
    let blockRemaining = 0
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]
      if (diagnoseHooks.length < 16 && DIAG_HOOK_LINE.test(line)) {
        const dLoc = `${rel}:${index + 1}`
        if (!seenDiagLocs.has(dLoc)) {
          seenDiagLocs.add(dLoc)
          diagnoseHooks.push({ location: dLoc, code: line.trim().slice(0, 180) })
          if (!diagLinesByRel.has(rel)) diagLinesByRel.set(rel, { lines, hits: [] })
          diagLinesByRel.get(rel).hits.push([index + 1, index + 1])
        }
      }
      if (conditionalMacros.length >= 32) continue
      const matched = MACRO_LINE.test(line)
      const isDirective = /^\s*#\s*(?:define|else|elif|endif)\b/.test(line)
      if (!matched && !(blockRemaining > 0 && isDirective)) {
        if (blockRemaining > 0) blockRemaining -= 1
        continue
      }
      if (matched && /^\s*#\s*(?:if|ifdef|ifndef)\b/.test(line)) blockRemaining = 8
      else if (/^\s*#\s*endif\b/.test(line)) blockRemaining = 0
      else if (blockRemaining > 0) blockRemaining -= 1
      const loc = `${rel}:${index + 1}`
      if (seenMacroLocs.has(loc)) continue
      seenMacroLocs.add(loc)
      conditionalMacros.push({ location: loc, code: line.trim().slice(0, 180) })
    }
  }
  for (const { rel, text } of diagExtraTexts) {
    if (diagnoseHooks.length >= 16) break
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length && diagnoseHooks.length < 16; index++) {
      const line = lines[index]
      if (!DIAG_HOOK_LINE.test(line)) continue
      const dLoc = `${rel}:${index + 1}`
      if (seenDiagLocs.has(dLoc)) continue
      seenDiagLocs.add(dLoc)
      diagnoseHooks.push({ location: dLoc, code: line.trim().slice(0, 180) })
      if (!diagLinesByRel.has(rel)) diagLinesByRel.set(rel, { lines, hits: [] })
      diagLinesByRel.get(rel).hits.push([index + 1, index + 1])
    }
  }
  // Slice ~20-line windows around matched diagnose/pgd registrations so the model sees callback
  // signatures, command table structs, and registration macros without extra read tool calls.
  let diagBudget = 66
  for (const [rel, { lines, hits }] of diagLinesByRel) {
    if (diagBudget <= 0 || diagnoseSnippets.length >= 3) break
    const windows = mergeLineWindows(hits, lines.length, 14, 8)
    for (const [start, rawEnd] of windows) {
      if (diagBudget <= 0 || diagnoseSnippets.length >= 3) break
      const end = Math.min(rawEnd, start + diagBudget - 1, start + 25)
      const numbered = lines.slice(start - 1, end).map((line, idx) => `${start + idx}: ${line.slice(0, 220)}`).join('\n')
      diagnoseSnippets.push({ path: rel, start_line: start, end_line: end, total_lines: lines.length, content: numbered })
      diagBudget -= (end - start + 1)
    }
  }
  // Discover nearby build rules and test subtrees along the ancestor chain without full-repo traversal.
  const queue = [...candidateDirs]
  const visitedDirs = new Set()
  const nearbyTestTexts = []
  const buildTargets = []
  const seenTargets = new Set()
  const addBuildTarget = item => {
    if (buildTargets.length >= 24) return
    const key = `${item.file}:${item.target}:${item.kind}`
    if (seenTargets.has(key)) return
    seenTargets.add(key)
    buildTargets.push(item)
  }
  while (queue.length && visitedDirs.size < 60) {
    const relDir = queue.shift()
    if (visitedDirs.has(relDir)) continue
    visitedDirs.add(relDir)
    const fullDir = relDir === '.' ? root : path.resolve(root, relDir)
    if (relDir !== '.' && !inside(root, fullDir)) continue
    let entries = []
    try { entries = await readdir(fullDir, { withFileTypes: true }) } catch { continue }
    const fileNames = entries.filter(e => e.isFile()).map(e => e.name).sort()
    const inTestDir = relDir.split('/').some(part => TEST_DIR_NAME.test(part))
    if (fileNames.includes('CMakeLists.txt') && cmakeRules.length < 16) {
      const cmakeRel = relDir === '.' ? 'CMakeLists.txt' : `${relDir}/CMakeLists.txt`
      const cmakeText = await readBoundedText(root, cmakeRel)
      if (cmakeText) {
        const hasGlob = /\bfile\s*\(\s*GLOB(?:_RECURSE)?\b/i.test(cmakeText)
        const configureDepends = hasGlob && /\bfile\s*\(\s*GLOB(?:_RECURSE)?[\s\S]{0,240}?CONFIGURE_DEPENDS\b/i.test(cmakeText)
        const hasAux = /\baux_source_directory\s*\(/i.test(cmakeText)
        const hasTarget = /\badd_(?:executable|library)\s*\(/i.test(cmakeText)
        const defs = new Set()
        const conditionalDefs = new Set()
        const cmakeLines = cmakeText.split(/\r?\n/)
        let ifDepth = 0
        const outputNames = new Map()
        for (let idx = 0; idx < cmakeLines.length; idx++) {
          const rawLine = cmakeLines[idx]
          const trimmed = rawLine.trim()
          if (!trimmed || trimmed.startsWith('#')) continue
          if (/^\s*if\s*\(/i.test(rawLine)) ifDepth++
          else if (/^\s*endif\s*\(/i.test(rawLine)) ifDepth = Math.max(0, ifDepth - 1)
          for (const match of rawLine.matchAll(FAULT_DEF_TOKEN)) {
            defs.add(match[1])
            if (inTestDir || ifDepth > 0 || rawLine.includes('$<')) conditionalDefs.add(match[1])
          }
          const libMatch = rawLine.match(/\badd_library\s*\(\s*([A-Za-z0-9_.-]+)(?:\s+(STATIC|SHARED|MODULE|OBJECT|INTERFACE))?/i)
          if (libMatch && !inTestDir) {
            const mode = (libMatch[2] || '').toUpperCase()
            addBuildTarget({
              file: cmakeRel,
              line: idx + 1,
              kind: mode === 'SHARED' ? 'shared_lib' : mode === 'OBJECT' ? 'object_lib' : mode === 'MODULE' ? 'shared_lib' : 'static_lib',
              target: libMatch[1],
            })
          }
          const exeMatch = rawLine.match(/\badd_executable\s*\(\s*([A-Za-z0-9_.-]+)/i)
          if (exeMatch && !inTestDir) {
            addBuildTarget({ file: cmakeRel, line: idx + 1, kind: 'executable', target: exeMatch[1] })
          }
          const outMatch = rawLine.match(/\bset_target_properties\s*\(\s*([A-Za-z0-9_.-]+)[\s\S]*?\bOUTPUT_NAME\s+"?([A-Za-z0-9_.-]+)"?/i)
          if (outMatch) outputNames.set(outMatch[1], outMatch[2])
        }
        for (const item of buildTargets) {
          if (item.file === cmakeRel && outputNames.has(item.target)) item.output_name = outputNames.get(item.target)
        }
        cmakeRules.push({
          path: cmakeRel,
          directory: relDir,
          source_collection: hasGlob ? 'file_glob' : hasAux ? 'aux_source_directory' : hasTarget ? 'explicit_list' : 'other',
          ...(hasGlob ? { configure_depends: configureDepends } : {}),
          ctest_or_gtest: /\b(?:enable_testing|add_test|gtest_discover_tests|GTest|gtest)\b/i.test(cmakeText),
          ...(defs.size ? { fault_definitions: [...defs] } : {}),
          ...(conditionalDefs.size ? { conditional_fault_definitions: [...conditionalDefs] } : {}),
        })
      }
    }
    if (!inTestDir && buildTargets.length < 24) {
      for (const mkName of ['Makefile', 'Kbuild', 'GNUmakefile']) {
        if (!fileNames.includes(mkName)) continue
        const mkRel = relDir === '.' ? mkName : `${relDir}/${mkName}`
        const mkText = await readBoundedText(root, mkRel, 65536)
        if (!mkText) continue
        const mkLines = mkText.split(/\r?\n/)
        for (let idx = 0; idx < mkLines.length && buildTargets.length < 24; idx++) {
          const line = mkLines[idx]
          if (!line || /^\s*#/.test(line)) continue
          const koMatch = line.match(/^\s*obj-[my]\s*[:+]?=\s*([A-Za-z0-9_.-]+)\.o\b/)
          if (koMatch) addBuildTarget({ file: mkRel, line: idx + 1, kind: 'kernel_module', target: `${koMatch[1]}.ko` })
          const libMatch = line.match(/\b(lib[A-Za-z0-9_.-]+\.(?:a|so(?:\.\d+)*))\b/)
          if (libMatch) addBuildTarget({ file: mkRel, line: idx + 1, kind: libMatch[1].endsWith('.a') ? 'static_lib' : 'shared_lib', target: libMatch[1] })
        }
      }
    }
    if (!inTestDir && buildTargets.length < 24) {
      for (const pyMeta of ['pyproject.toml', 'setup.py', 'pytest.ini', 'conftest.py']) {
        if (fileNames.includes(pyMeta)) {
          addBuildTarget({ file: relDir === '.' ? pyMeta : `${relDir}/${pyMeta}`, line: 1, kind: 'python_project', target: pyMeta })
        }
      }
    }
    const testFiles = fileNames.filter(name => TEST_FILE_NAME.test(name) || (TEST_DIR_NAME.test(path.posix.basename(relDir)) && /\.(?:c|cc|cpp|cxx|py|sh)$/i.test(name)))
    if (testFiles.length && testDirectories.length < 10) {
      const sampleRel = relDir === '.' ? testFiles[0] : `${relDir}/${testFiles[0]}`
      const sampleText = await readBoundedText(root, sampleRel, 65536)
      const isGtest = Boolean(sampleText && /\bgtest\b|TEST(?:_F|_P)?\s*\(/.test(sampleText))
      const isPytest = sampleRel.endsWith('.py') && Boolean(sampleText && /\bpytest\b|def\s+test_/.test(sampleText))
      const isShell = /\.(?:sh|bash)$/i.test(sampleRel)
      testDirectories.push({
        directory: relDir,
        framework: isGtest ? 'gtest' : isPytest ? 'pytest' : isShell ? 'shell' : 'native',
        sample_files: testFiles.slice(0, 8),
      })
      if (!sampleTestSnippet && sampleText) {
        const sampleLines = sampleText.split(/\r?\n/)
        const take = Math.min(sampleLines.length, 40)
        sampleTestSnippet = {
          path: sampleRel,
          total_lines: sampleLines.length,
          content: sampleLines.slice(0, take).map((line, idx) => `${idx + 1}: ${line.slice(0, 220)}`).join('\n'),
        }
      }
      if (sampleText && nearbyTestTexts.length < 12) nearbyTestTexts.push({ rel: sampleRel, text: sampleText })
      for (const extraName of testFiles.slice(1, 6)) {
        if (nearbyTestTexts.length >= 12) break
        const extraRel = relDir === '.' ? extraName : `${relDir}/${extraName}`
        const extraText = await readBoundedText(root, extraRel, 65536)
        if (extraText) nearbyTestTexts.push({ rel: extraRel, text: extraText })
      }
    }
    for (const sub of entries) {
      if (!sub.isDirectory() || sub.name.startsWith('.')) continue
      const childRel = relDir === '.' ? sub.name : `${relDir}/${sub.name}`
      const depth = childRel.split('/').length
      if (TEST_DIR_NAME.test(sub.name) || (TEST_DIR_NAME.test(path.posix.basename(relDir)) && depth <= 6)) queue.push(childRel)
    }
  }
  if (targetSymbols.size && nearbyTestTexts.length) {
    const escaped = [...targetSymbols].map(sym => sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const symbolRegex = new RegExp(`\\b(${escaped.join('|')})\\b`)
    for (const { rel, text } of nearbyTestTexts) {
      if (existingSymbolTests.length >= 12) break
      const lines = text.split(/\r?\n/)
      for (let idx = 0; idx < lines.length && existingSymbolTests.length < 12; idx++) {
        const line = lines[idx]
        if (!line || /^\s*(?:\/\/|\/\*|\*|#\s*include\b)/.test(line)) continue
        const m = symbolRegex.exec(line)
        if (m) existingSymbolTests.push({ symbol: m[1], path: rel, line: idx + 1, code: line.trim().slice(0, 180) })
      }
    }
  }
  const allFaultDefs = new Map()
  const conditionalFaultSet = new Set()
  for (const rule of cmakeRules) {
    for (const macro of rule.fault_definitions ?? []) {
      if (!allFaultDefs.has(macro)) allFaultDefs.set(macro, [])
      allFaultDefs.get(macro).push(rule.path)
    }
    for (const macro of rule.conditional_fault_definitions ?? []) conditionalFaultSet.add(macro)
  }
  const faultMacros = [...allFaultDefs.entries()].map(([name, definedIn]) => {
    const token = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)
    const usageCount = moduleSourceTexts.filter(item => token.test(item.text)).length
    return {
      name,
      defined_in: definedIn,
      module_usage_count: usageCount,
      conditional_or_test: conditionalFaultSet.has(name),
    }
  })
  if (!moduleFiles.length && !conditionalMacros.length && !diagnoseHooks.length && !diagnoseSnippets.length && !cmakeRules.length && !testDirectories.length && !faultMacros.length && !targetSnippets.length && !existingSymbolTests.length && !buildTargets.length) return null
  return {
    ...(targetPaths.length ? { target_files: targetPaths.slice(0, 8) } : {}),
    ...(targetSnippets.length ? { target_snippets: targetSnippets } : {}),
    ...(moduleFiles.length ? { module_files: moduleFiles } : {}),
    ...(conditionalMacros.length ? { conditional_macros: conditionalMacros } : {}),
    ...(diagnoseHooks.length ? { diagnose_hooks: diagnoseHooks } : {}),
    ...(diagnoseSnippets.length ? { diagnose_snippets: diagnoseSnippets } : {}),
    ...(buildTargets.length ? { build_targets: buildTargets } : {}),
    ...(testDirectories.length ? { test_directories: testDirectories } : {}),
    ...(sampleTestSnippet ? { sample_test_snippet: sampleTestSnippet } : {}),
    ...(existingSymbolTests.length ? { existing_symbol_tests: existingSymbolTests } : {}),
    ...(cmakeRules.length ? { cmake_rules: cmakeRules } : {}),
    ...(faultMacros.length ? { fault_macros: faultMacros } : {}),
  }
}

// What the generator reads. The full task record repeats each selected case in
// its projection, source_record and evidence copies and carries host bookkeeping
// (status, model, pipeline, verification) the generator never needs.
export function compactGenerationInput(record, analysisSource) {
  const sources = new Map((record.source_repositories ?? []).map(repo => [repo.repo_id, repo]))
  const comparison = value => value && value.available !== false ? {
    changed_count: value.changed_count ?? 0, files: value.files ?? [], eol_only_count: value.eol_only_count ?? 0, lfs_equivalent_count: value.lfs_equivalent_count ?? 0,
  } : null
  return dedupeRepeatedValues({
    task_id: record.id, run_id: record.run_id, case_keys: record.case_keys,
    delivery_mode: normalizeDeliveryMode(record.delivery_mode),
    build_variant: normalizeBuildVariant(record.build_variant),
    instructions: record.instructions || '',
    analysis_source: analysisSource,
    ...(record.analysis_context ? { analysis_context: record.analysis_context } : {}),
    repositories: record.repositories.map(repo => ({
      repo_id: repo.repo_id, path: repo.path, base_commit: repo.base_commit,
      sync_branch: repo.sync_branch, source_commit: repo.source_commit, personal_commit: repo.personal_commit,
      ...(repo.base_branch ? { base_branch: repo.base_branch } : {}),
      analysis_commit: repo.analysis_commit ?? null,
      analysis_snapshot_comparison: comparison(sources.get(repo.repo_id)?.comparison),
      ...(repo.harness ? { harness: repo.harness } : {}),
    })),
    cases: (record.cases ?? []).map(({ content_hash, ...item }) => item),
  })
}

const INLINE_INPUT_MAX_CHARS = 40000

export function injectionPrompt({ record, inputPath, outputPath, compactInput = '', referencePath = null, referenceError = '', limits = resolveInjectionBudget(record, {}, record.budget) }) {
  const posixInput = posixPath(inputPath), posixOutput = posixPath(outputPath), posixRef = referencePath ? posixPath(referencePath) : null
  const draftPath = posixOutput.slice(0, posixOutput.lastIndexOf('/') + 1) + 'result.draft.json'
  const inlined = typeof compactInput === 'string' && compactInput.length > 0 && compactInput.length <= INLINE_INPUT_MAX_CHARS
  const deliveryMode = normalizeDeliveryMode(record?.delivery_mode)
  const buildVariant = normalizeBuildVariant(record?.build_variant)
  const modeGuidance = deliveryMode === 'unit_test'
    ? '当前交付形态为 unit_test（仓内单元测试 / GTest）：若 repositories[].harness 给出了 C/C++ 单元测试环境（test_directories 含 gtest/native 或 cmake_rules/fault_macros）：① 若 fault_macros 显示某测试编译宏（如 -D*_SIMU_FAULT）的 module_usage_count=0，说明当前模块无现成注入消费点，直接在目标函数对应的 #ifdef <测试宏> 保护下植入默认关闭的最小控制桩，不要全仓搜寻既有框架；② 按 Option A 在 test_directories 配套新增（before=null）或补充 gtest 用例文件，在同一测试目标内依次覆盖“桩默认关闭正常路径 → 启用桩命中目标超时/错误分支 → 复位后恢复正常”，同进程测试优先通过受控开关函数/原子计数或环境变量触发，阻塞等待必须有界且时长直接复用源码超时宏或兼容 harness.conditional_macros 中的 ASAN/非 ASAN 阈值（严禁写死小于 ASAN 超时阈值的短常数）；③ 若对应 cmake_rules 为 file_glob，无需修改构建文件，若 configure_depends=false 则在 steps 中先执行 cmake 重新生成以纳入新测试文件，运行 gtest 时指定 --gtest_filter 并校验实际执行用例数 >= 1（防止匹配 0 条用例时仍返回 0）。'
    : `当前交付形态为 product_package（个人分支出产品大包同源构建并部署验证，目标部署变体：${buildVariant === 'hitest' ? 'hitest 精准' : '正常 debug'}）：① 严禁把业务桩代码包在产品构建默认未定义的条件/测试编译宏（如 harness.fault_macros 中 conditional_or_test=true 的宏、*_SIMU_FAULT、LLT/UT 专属开关）内，避免产品配置出包时桩被编译期整体剔除；桩代码必须无条件参与目标组件常规编译（保证同一份源码在正常 debug 与 hitest 精准构建下均可编入组件库与宿主二进制），且运行期必须默认关闭（零副作用），严禁写死参数导致每次进程启动必然触发故障；② 按触发时机选择门控形态（平台实测约束 L1：平台 init 守护拉起 C/C++ 宿主进程时不传递环境变量，除非用户明确说明目标进程可注入环境，否则严禁以 getenv() 作为唯一触发通道）：若桩点位于【稳态运行期路径】（连接/IO/管理命令/周期任务），优先直接复用 repositories[].harness.diagnose_snippets / diagnose_hooks 中预提取的模块诊断命令回调函数签名与注册宏壳子（如 diagnose/pgd），在进程内参数化控制开关、步骤号、时长与剩余次数（命中原子递减至 0 自动恢复，无需重启进程）；若桩点位于【进程启动/模块初始化路径】（不重启走不到初始化，重启进程又会使纯内存开关归零），采用“一次性自毁控制文件（如 /dev/shm/<唯一桩标记> 或 /tmp/<唯一桩标记>，桩读到参数后立即 unlink/remove 删除文件再注入故障）”门控（模块有 diagnose/pgd 注册入口时可同时提供子命令写入/清理该文件，也可由测试命令直接写入），实现“默认无文件正常初始化 → 写文件后单次重拉宿主进程命中故障并自毁文件 → 再次重拉自动恢复正常”；③ 遵守平台持久化与守护拉起约束（L2）：平台节点重启会从部署包镜像恢复运行时文件（手工替换/盒上重链在节点重启后还原，持久化走大包）；宿主进程必须由平台守护拉起（脱离守护手工直接执行宿主二进制会因缺少运行时库路径即刻失败，严禁在 steps/cleanup 中直接运行宿主二进制）；初始化路径需要重拉宿主进程时，先落盘单次自毁控制文件，再通过平台服务重启命令或单次终止当前宿主进程由平台守护自动重拉（约秒级拉起新进程，核验新 PID 与命中日志，禁止无界循环强杀）；④ 不要无故修改单元测试目录（test/ut/llt）或单测 CMakeLists.txt；若业务组件 CMakeLists.txt 将正常 debug 与 hitest 拆分为多个 target 且新增源文件/定义，须同步接入两侧 target；结合 repositories[].harness.build_targets，在 delivery.replace_files 中逐项列明修改源码归属的组件库/模块产物名（用于构建后核验组件库与大包宿主二进制同源带桩，以及可选临时单文件快验），严禁编造库名。`
  return [
    '你正在执行独立的 PANGEA 用例打桩代码生成任务。不要创建分析 Run，也不要调用 Graph bind/settle/work-finish。',
    inlined
      ? `任务输入 JSON 已直接内联在本文末 <task_input_json> 中（无需首轮再调用 read 读取 ${posixInput}；若后续发生上下文压缩丢失细节，可重新读取 ${posixInput}）。其中 cases 是已选用例，analysis_context 是关联风险/覆盖率缺口/流程证据，repositories 含源码副本及宿主预扫描的 harness 事实。输入中 {"$same_as": "<路径>"} 表示该处内容与所指路径（$ 为输入根）的值完全相同，已去重以缩短输入。`
      : `先读取任务输入 JSON：${posixInput}。其中 cases 是已选用例，analysis_context 是关联风险/覆盖率缺口/流程证据，repositories 含本次独立源码副本、固定提交及宿主预扫描的 harness 事实。输入中 {"$same_as": "<路径>"} 表示该处内容与所指路径（$ 为输入根）的值完全相同，已去重以缩短输入。`,
    '宿主已确认的事实，无需再用工具探测：源码副本是宿主刚检出的干净固定提交（不必运行 git status/log 确认）；宿主写入 edits 时按每个文件现有的 CRLF/LF 风格换行，before/after 用 \\n 即可，不必检查换行符；Git、构建与推送均由宿主完成。',
    ...(posixRef ? [`参考结果：${posixRef} 是本任务上一次生成的完整结果 JSON。优先复用其中仍然成立的桩点设计、profiles 与 edits，只针对当前源码重新定位 before 原文并修正失效或被指出的问题；不要从零重新调查。与当前源码冲突时以源码为准。${referenceError ? `上一次未完成的原因：${referenceError}` : ''}`] : []),
    `读取任务输入后，先在 ${draftPath} 保存 JSON 草稿，含已选用例的 case_key 及 points、profiles、edits、delivery 骨架。定位桩点后及时补全草稿，续写时复用已确认内容。草稿不能作为最终交付，完整结果只写入 ${posixOutput}。`,
    `本次探索预算为 ${limits.softToolCalls} 次只读工具调用。优先使用 repositories[].harness.target_snippets 中带行号的源码、diagnose_snippets 与 diagnose_hooks 中的回调签名与注册样板、build_targets 中的构建目标线索、sample_test_snippet 与 existing_symbol_tests 中的测试样板及既有调用位置。能唯一定位 edits[].before 与构建归属时立即生成结果，按需补读缺失头文件或调用点，禁止用 bash 执行 ls/find 遍历目录，禁止研究全仓构建脚本。`,
    modeGuidance,
    '只在这些仓库内调查需要的实现与既有调测入口。核对所选用例引用的 analysis_source 冻结片段与本次源码副本，分析基线与本次基线不同则重新定位；只比较相关位置，差异对注入方案的影响写入 summary，不重做全仓分析。',
    '不要修改或推送源码仓库，不运行构建或安装命令。唯一交付是下述 JSON 文件；宿主负责精确写入、提交和推送。',
    '源码副本是只读输入，包括拟新增文件的位置：禁止用 write/edit/apply_patch 或 shell 直接在 repositories 中创建或修改文件，也不要先写源文件再把它读回生成 edits。新增模块的完整源码放进 edits[].after 字符串，before=null；已有文件修改用 before/after 字符串描述。',
    '防单步超长输出截断与定界符越界：edits[].before 只截取当前文件中唯一匹配的最短 1~5 行原文，严禁整函数大段复制；修改 CMakeLists.txt、函数参数或初始化列表时，before 必须包含闭合定界符 `)`/`}` 并在定界符内部插入新项，严禁对以 `)`/`}` 结尾的行做行后追加（宿主会对修改的 CMake 文件执行确定性词法语法检查）；不要在思考或回复正文中预先默写整份源码或完整 JSON。可直接用 write 工具写入目标 JSON，或在输出文件的父目录写简短脚本生成目标 JSON。交付前确认输出文件存在、JSON 可解析且 edits 非空，然后立即结束；聊天里的代码块不能代替磁盘交付。',
    '若目标源码为 Python（.py）或 Shell（.sh/.bash）脚本：运行期优先通过环境变量（如 os.environ.get("PANGEA_FI") 或 ${PANGEA_FI:-}）控制故障触发并默认关闭，delivery.artifact_verify 可使用 python3 -m py_compile <脚本> / bash -n <脚本> 或 grep -Fq "<marker>" <脚本> 校验。',
    '本任务不搭建模拟 HTTP/数据库/容器栈，不启动后台服务，不执行 profiles 中的部署或业务操作。自检限定为 JSON 合同、原文替换唯一性及源码语法；真实构建与端到端实测由宿主后续执行，不能把模拟结果写成实测结论。',
    '先完成调用路径与副作用判断，再生成实际可编译的修改。故障注入制造原因，保留原有错误处理和恢复逻辑，不直接篡改预期结果。',
    '同包多个桩默认关闭，具有独立启停方式。限定目标对象/调用阶段/次数，记录实际命中，次数配置为零或负数时明确禁用。凡在 points[].times 或自述中声明有限触发次数（如 times=1 / “命中后消耗一次”），内存态开关必须在命中时原子递减（fetch_sub / --），文件门控必须在命中时立即 unlink/remove 消费或改写剩余次数（注意 getenv() 返回只读环境变量不会自行递减）；若实现为常驻开关依赖外部手动关闭，则 times 与自述须如实写明持续生效，严禁自述“消耗一次”而实现只读不减。优先复用真实已有 diagnose/调测入口；没有时实现符合项目语言与平台约束的最小受控入口，并把必要源文件/构建接入一起纳入 edits。',
    '逐用例说明按真实执行顺序组织：关闭全部桩验证正常基线 → 启用目标桩执行并检查实际命中及故障后状态 → 关闭桩或耗尽次数后验证恢复（若开关仅启动时读取则写明写入单次自毁控制文件与单次重拉顺序；分轮/组合桩写明触发顺序，基线准备不得提前消耗一次性桩）。同一分支上已有兼容桩点须复用；不能落地的部分写入 limitations，不能编造命令或宣称已编译/实测。',
    '逐步核对观测断言：不得断言目录只剩业务文件；时间戳考虑实际精度并结合内容/计数验证恢复；区分命令退出码与业务返回值。',
    '安全合同 v2（包括参考旧结果和复用结果）：每个 points 元素增加 trigger_scope:{current_input:string,excluded_inputs:[string]}，明确真实调用链上当前请求/当前操作的来源与匹配表达式。禁止用完整 SQL 参数、序列化历史、日志或持久化上下文的全文匹配代替当前输入；历史里含标记而当前输入不含时不得命中、不得消耗次数。不能可靠隔离当前输入时停止该方案，不能扩大命中范围。',
    '每个 profile 增加 safety:{setup:[string],negative_steps:[string],negative_point_ids:[id],cleanup:[string],cleanup_verify:[string]}。这些数组均须非空、可执行，negative_point_ids 覆盖本 profile 全部桩点。setup 先保存原控制状态（包括文件原本不存在及原始字节）和本轮独占资源标识；negative_steps 在全新未消耗的次数预算下验证非目标历史/上下文不触发、计数不变，然后 steps 验证目标确实命中、重试和撤桩恢复。不要通过先耗尽次数制造负向通过。',
    '宿主按 setup → negative_steps → steps 顺序执行，并在同一 profile 的独立 shell 中安装 EXIT/INT/TERM 清理。cleanup 必须独立幂等、容忍 setup 只执行一部分和未定义变量，恢复原控制状态、只清理本轮创建且确属本轮的测试数据/服务；cleanup_verify 独立验证精确恢复与资源清理。不要覆盖宿主 trap、使用 exec 替换宿主或在后台留下未等待的业务命令；Python/其他子进程也须以 try/finally 处理自身资源。清理所需状态不可只存于已退出的子进程内存。保留证据日志；SIGKILL/断电等不可捕获退出明确列入 limitations。',
    '资源清理必须覆盖本轮登录创建的认证会话/令牌，而不只是 HTTP 连接与业务数据；在 finally/cleanup 撤销或删除仅本轮拥有的认证会话，并独立查询确认不再有效。创建远端业务对象前先持久化本轮唯一 ID/所有权凭据，成功响应到达后先登记资源再做结果断言，以便请求已成功但断言失败/超时也能回收；禁止按用户或时间范围批量删除不属于本轮的数据。含认证信息的状态文件须限制访问且不得写进证据日志。',
    '清理不能把快照损坏/丢失等同于原状态不存在；原本存在而备份缺失时必须保留现状并报错，不得擅自删除控制文件或宣称恢复成功。清理某资源失败后仍应尝试其它资源，最终汇总失败并非零退出；验证不能吞错。',
    '恢复备份必须验证完整性：用明确存在标记、严格类型与严格解码（Python base64.b64decode(..., validate=True)），必要时核对原字节哈希。备份缺失或解码损坏不能跳过检查后打印成功，也不能把非法编码宽松解码成空字节并覆盖现状；无法证明原状态时清理与独立核验均须非零。每项资源恢复使用独立异常边界，读取/解码/写入控制备份失败仍须继续撤销本轮认证资源与清理业务数据，最后汇总失败。',
    '空文件（零字节/空 base64 字符串）是合法的原始快照，必须与字段不存在、备份损坏分开判定，不能用字符串 truthiness 判断备份是否存在。覆盖正常存在、原本不存在、原本为空三种恢复基线。登录等资源分配调用前持久化本轮唯一所有权标识；获得凭据后立即落盘，先于任何后续身份探测或断言。后续探测失败或调用结果未知时，也要能按本轮唯一标识回收并核验；不能把“尚未登记 token”当作“未创建会话”而报告成功。',
    '核对运行时库的真实数据形状：数据库驱动默认 tuple 行不能直接 dict(row)，需显式字典行工厂或按列名转换；不能仅凭语法检查推断运行成功。控制开关与次数必须严格校验类型，字符串 false 等非布尔值不能因 truthy 被当作启用；异常或不完整控制数据默认禁用。',
    '交付契约 v3：顶层必须包含 delivery:{mode:"product_package"|"unit_test", build_requirement:string, replace_files:[{artifact:string, kind:"static_lib"|"shared_lib"|"kernel_module"|"executable"|"script"|"other", source_files:[string], build_evidence:string, post_replace_action:string}], marker_strings:[string], artifact_verify:[string]}。其中 marker_strings 为编入目标产物的唯一字面量（如命中日志标识、diagnose 子命令名或控制文件名），必须逐字出现在 edits[].after 中；replace_files 必须覆盖本次修改的全部业务源码文件。',
    'JSON 结构：{summary:string, delivery:{mode,build_requirement,replace_files:[{artifact,kind,source_files:[string],build_evidence,post_replace_action}],marker_strings:[string],artifact_verify:[string]}, points:[{id,case_keys:[string],repo_id,path,symbol,action,trigger,trigger_scope:{current_input:string,excluded_inputs:[string]},times,enable,disable,observe,cleanup,depends_on:[id],exclusive_with:[id]}], profiles:[{case_key,point_ids:[id],safety:{setup:[string],negative_steps:[string],negative_point_ids:[id],cleanup:[string],cleanup_verify:[string]},steps:[string]}], edits:[{repo_id,path,point_ids:[id],before:string|null,after:string}], limitations:[string]}。',
    '为支持独立撤回，edits 每一项都要填写 point_ids。每个桩点必须在声明的 repo_id/path 有独立的修改，只列自身 id；同文件也要逐桩拆分，不要把多处逻辑合成整文件替换。共用函数、声明、构建接入各写一项，列全所有依赖者 id。每条独立修改须使用未打桩原文作为唯一锚点。桩点依赖写入 depends_on。',
    'case_key 必须逐字使用输入的 case_key。points/profiles 是业务说明；edits 才是实际修改。before 为当前文件中唯一出现的原文，after 为替换内容；新增文件 before=null。path 为仓库相对路径。不要包含 .git 文件，不删除文件。',
    'profiles 必须与输入 case_keys 一一对应：总数相同、case_key 集合相同且每个 case_key 只出现一次；同一用例的多轮场景合并在同一个 profile.steps 中，steps 数组每个元素都必须是非空的可执行命令或 # 注释行（禁止放入空字符串 "" 或纯空白元素，分节请用 # 注释），给出能直接执行的启用、关闭及命中检查方法，变量先定义后使用，不用伪命令或“同上”。',
    '宿主会将同一 profile.steps 按顺序原样拼入头部带 set -euo pipefail 的单个 bash 脚本执行，并需兼容 macOS 默认 bash 3.2（UTF-8/C.UTF-8）：禁止 declare -A、mapfile/readarray、|&、${var,,} 等 Bash 4+ 语法；变量紧邻中文或非 ASCII 标点时必须写作 ${VAR}；严禁把缺少末尾换行的数据交给 read（如 curl 应用 code=$(curl -sS -o "$body_file" -w \'%{http_code}\' ...) 分离响应体与状态码，或用 read -r var || [[ -n "$var" ]]）；pipefail 下“无匹配”断言用 ! grep -q；内嵌 Python 用 True/False/None，SQL 聚合遵守 GROUP BY，关键断言失败须非零退出。',
    `把完整 JSON 写入 ${posixOutput}，写完结束。任务 ID：${record.id}。`,
    ...(inlined ? [`<task_input_json>\n${compactInput}\n</task_input_json>`] : []),
  ].join('\n')
}

export function normalizeInjectionResult(value) {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value.profiles)) {
    for (const profile of value.profiles) {
      if (profile && Array.isArray(profile.steps)) {
        // Strip empty/whitespace separator lines while keeping non-string items
        // intact so checkInjectionResult still rejects malformed element types.
        profile.steps = profile.steps.filter(step => typeof step !== 'string' || step.trim().length > 0)
      }
    }
  }
  if (Array.isArray(value.limitations)) {
    value.limitations = value.limitations.filter(item => typeof item !== 'string' || item.trim().length > 0)
  }
  if (value.delivery && typeof value.delivery === 'object') {
    if (Array.isArray(value.delivery.marker_strings)) {
      value.delivery.marker_strings = [...new Set(value.delivery.marker_strings.map(item => typeof item === 'string' ? item.trim() : item).filter(item => typeof item !== 'string' || item.length > 0))]
    }
    if (Array.isArray(value.delivery.artifact_verify)) {
      value.delivery.artifact_verify = value.delivery.artifact_verify.filter(item => typeof item !== 'string' || item.trim().length > 0)
    }
  }
  return value
}

const isBusinessSourceEdit = (editPath) => {
  const norm = posixPath(editPath || '')
  if (!norm || IS_CMAKE_FILE.test(norm) || /(?:^|\/)(?:Makefile|Kbuild|GNUmakefile)$/i.test(norm)) return false
  if (norm.split('/').some(part => TEST_DIR_NAME.test(part)) || TEST_FILE_NAME.test(path.posix.basename(norm))) return false
  return true
}

const sourceFileCovered = (edit, replaceFiles, allowBasename = false) => {
  const normPath = posixPath(edit.path || '')
  const repoPrefixed = `${edit.repo_id}:${normPath}`
  const slashPrefixed = `${edit.repo_id}/${normPath}`
  const base = path.posix.basename(normPath)
  for (const item of replaceFiles) {
    for (const ref of item.source_files || []) {
      const clean = posixPath(String(ref || '').trim()).replace(/^\.\/+/, '')
      if (!clean) continue
      if (clean === normPath || clean === repoPrefixed || clean === slashPrefixed || (allowBasename && clean === base)) return true
    }
  }
  return false
}

export function collectConsistencyNotices(value, record = null) {
  const notices = []
  if (!value || typeof value !== 'object') return notices
  const points = Array.isArray(value.points) ? value.points : []
  const edits = Array.isArray(value.edits) ? value.edits : []
  const declaresFiniteTimes = points.some(point => {
    const t = point?.times
    if (typeof t === 'number' && Number.isFinite(t) && t > 0) return true
    if (typeof t === 'string' && /(?:^\s*[1-9]\d*\s*(?:次)?\s*$|消耗\s*(?:1|一|\d+)\s*次|单次|一次)/.test(t)) return true
    const desc = `${point?.trigger ?? ''} ${point?.action ?? ''}`
    return /消耗\s*(?:1|一|\d+)\s*次|命中后递减/.test(desc)
  })
  if (declaresFiniteTimes && edits.length) {
    const afterBlob = edits.map(e => typeof e?.after === 'string' ? e.after : '').join('\n')
    const hasDecrementOrStateWrite = /(?:--|\-=|fetch_sub|__sync_sub_and_fetch|__atomic_sub_fetch|atomic_dec|atomic_sub|compare_exchange|setenv|unsetenv|unlink\s*\(|remove\s*\(|-\s*1\b|hits\s*>=|count\s*>=|remaining\s*<=)/i.test(afterBlob)
    if (!hasDecrementOrStateWrite) {
      notices.push('一致性提醒：桩点声明了有限触发次数（如单次/消耗一次），但补丁源码中未检测到明显的计数递减、状态更新或控制文件 unlink 删除语句，请核对差异确认未出现“只读 getenv 不递减”的无限触发。')
    }
  }
  const deliveryMode = normalizeDeliveryMode(record?.delivery_mode ?? value?.delivery?.mode)
  if (deliveryMode === 'product_package') {
    const cBusinessEdits = edits.filter(e => isBusinessSourceEdit(e?.path) && SOURCE_EXT.test(e?.path || ''))
    if (cBusinessEdits.length) {
      const cAfterBlob = cBusinessEdits.map(e => typeof e?.after === 'string' ? e.after : '').join('\n')
      const newlyAddedGetenv = cBusinessEdits.some(e => /\bgetenv\s*\(/.test(e?.after || '') && !/\bgetenv\s*\(/.test(e?.before || ''))
      const hasDiagOrFileGate = /\b(?:diagnose\w*|diag_\w*|dbg_cmd\w*|debug_cmd\w*|pgd_cmd\w*|reg_cmd\w*|cli_\w*|fopen|open|access|stat|lstat|unlink|remove)\s*\(/i.test(cAfterBlob)
        || /(?:DIAG|DBG|CLI|PGD)_[A-Z0-9_]*(?:CMD|REG)/i.test(cAfterBlob)
      if (newlyAddedGetenv && !hasDiagOrFileGate) {
        notices.push('平台限制提醒（L1）：当前产品包 C/C++ 补丁仅新增了 getenv() 环境变量门控；若目标宿主进程由平台 init 守护拉起（无法传递环境变量），桩将无法触发。建议稳态运行期路径改用模块 diagnose/pgd 命令触发，初始化路径改用“读到即 unlink 删除”的单次控制文件门控。')
      }
      const declaresHardcoded = points.some(p => /(?:写死|常量化|无条件触发|每次(?:进程)?启动必|拆除环境变量)/.test(`${p?.trigger ?? ''} ${p?.enable ?? ''}`))
      const lacksConditionalBranch = !/\b(?:if|switch)\s*\(|\?/.test(cAfterBlob)
        && points.some(p => /^(?:无|写死|常量化|编译写死|启动即触发|none|n\/a)$/i.test(String(p?.enable ?? '').trim()))
      if (declaresHardcoded || lacksConditionalBranch) {
        notices.push('平台限制提醒（L2）：检测到触发参数写死或缺少运行期门控；大包部署后每次宿主进程启动均会触发故障（模块持续停留失败态，无法同包验证恢复），恢复需重出干净基线包，不适合常态化驻留。')
      }
    }
    if (record?.generation_contract_version >= 3) {
      const replaceFiles = normalizeReplaceFiles(value?.delivery?.replace_files)
      if (!replaceFiles.length || replaceFiles.some(item => !item.source_files.length)) {
        notices.push('交付信息提醒：delivery.replace_files 缺少部分产物或对应源码说明（若走个人分支流水线出整包可忽略）。')
      } else {
        const businessEdits = edits.filter(edit => isBusinessSourceEdit(edit.path))
        const basenameCounts = new Map()
        for (const edit of businessEdits) {
          const base = path.posix.basename(posixPath(edit.path || ''))
          basenameCounts.set(base, (basenameCounts.get(base) ?? 0) + 1)
        }
        const uncovered = businessEdits
          .filter(edit => !sourceFileCovered(edit, replaceFiles, basenameCounts.get(path.posix.basename(posixPath(edit.path || ''))) === 1))
          .map(edit => posixPath(edit.path))
        if (uncovered.length) {
          notices.push(`交付信息提醒：delivery.replace_files 未标注部分已修改业务源码的产物归属（${[...new Set(uncovered)].join('、')}），若走个人分支整包流水线可直接出包。`)
        }
      }
    }
  }
  const profiles = Array.isArray(value.profiles) ? value.profiles : []
  if (record?.generation_contract_version >= 2) {
    const hasCommands = items => Array.isArray(items) && items.length > 0
      && items.every(item => typeof item === 'string' && item.trim())
      && items.some(item => item.split('\n').some(line => line.trim() && !line.trim().startsWith('#')))
    const missingScopeIds = points
      .filter(point => {
        const scope = point?.trigger_scope
        return !scope || typeof scope.current_input !== 'string' || !scope.current_input.trim()
          || !Array.isArray(scope.excluded_inputs) || !scope.excluded_inputs.length
          || scope.excluded_inputs.some(item => typeof item !== 'string' || !item.trim())
      })
      .map(point => point?.id || '?')
    if (missingScopeIds.length) {
      notices.push(`桩点范围提醒：桩点 ${missingScopeIds.join('、')} 未填写完整的 trigger_scope（当前输入来源与非目标排除范围），执行前请人工核对触发条件。`)
    }
    const missingSafetyCases = profiles
      .filter(profile => {
        const safety = profile?.safety
        return !safety || ['setup', 'negative_steps', 'cleanup', 'cleanup_verify'].some(key => !hasCommands(safety[key]))
          || !Array.isArray(safety.negative_point_ids) || !Array.isArray(profile.point_ids)
          || profile.point_ids.some(id => !safety.negative_point_ids.includes(id))
          || safety.negative_point_ids.some(id => !profile.point_ids.includes(id))
      })
      .map(profile => profile?.case_key || '?')
    if (missingSafetyCases.length) {
      notices.push(`安全清理提醒：用例 ${missingSafetyCases.join('、')} 缺少完整的 safety（负向验证/退出清理/恢复检查），导出脚本将按普通步骤生成。`)
    }
  }
  if (record?.generation_contract_version >= 3) {
    const delivery = value.delivery
    if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery)) {
      notices.push('交付信息提醒：结果未提供 delivery 交付信息（构建前提、产物清单与桩特征标识），不影响出包。')
    } else {
      if (typeof delivery.build_requirement !== 'string' || !delivery.build_requirement.trim()) {
        notices.push('交付信息提醒：delivery.build_requirement 未填写构建配置前提，请按默认环境编译。')
      }
      const markers = Array.isArray(delivery.marker_strings)
        ? delivery.marker_strings.filter(item => typeof item === 'string' && item.trim().length >= 4).map(item => item.trim())
        : []
      if (!markers.length) {
        notices.push('交付信息提醒：delivery.marker_strings 未提供长度 >= 4 的桩特征字面量，真机核验时将跳过二进制特征核对。')
      } else {
        const allAfter = edits.map(edit => typeof edit?.after === 'string' ? edit.after : '').join('\n')
        const missingMarkers = markers.filter(marker => !allAfter.includes(marker))
        if (missingMarkers.length) {
          notices.push(`交付信息提醒：delivery.marker_strings 中的标识（${missingMarkers.join('、')}）未在 edits[].after 中找到，真机核验前请核对。`)
        }
      }
    }
  }
  return notices
}

export function checkInjectionResult(value, record) {
  normalizeInjectionResult(value)
  if (!value || !Array.isArray(value.edits) || !value.edits.length) throw serviceError('Agent 未提供实际代码修改；本轮未形成修改，可重新生成')
  if (!Array.isArray(value.points) || !value.points.length || !Array.isArray(value.profiles)) throw serviceError('生成结果缺少桩点或逐用例执行说明')
  const repoIds = new Set(record.repositories.map(repo => repo.repo_id)), pointIds = new Set()
  for (const point of value.points) {
    if (!point || typeof point.id !== 'string' || !point.id || pointIds.has(point.id) || !repoIds.has(point.repo_id)) throw serviceError('生成结果包含重复桩点编号或未选择的仓库')
    pointIds.add(point.id)
  }
  for (const key of record.case_keys) {
    const profiles = value.profiles.filter(profile => profile?.case_key === key)
    if (profiles.length !== 1 || !Array.isArray(profiles[0].steps) || !profiles[0].steps.length
      || profiles[0].steps.some(step => typeof step !== 'string' || !step.trim())
      || !Array.isArray(profiles[0].point_ids) || !profiles[0].point_ids.length
      || profiles[0].point_ids.some(point => !pointIds.has(point))) throw serviceError(`用例 ${key} 缺少可读取的桩点引用或执行说明`)
  }
  if (value.edits.some(edit => !edit || !repoIds.has(edit.repo_id))) throw serviceError('代码修改引用了未选择的仓库')
  for (const edit of value.edits) {
    if (typeof edit.before === 'string' && edit.before === edit.after) throw serviceError(`代码修改前后内容相同：${edit.path}`)
  }
  const editedByRepo = new Map()
  for (const edit of value.edits) {
    if (!editedByRepo.has(edit.repo_id)) editedByRepo.set(edit.repo_id, new Set())
    editedByRepo.get(edit.repo_id).add(posixPath(edit.path))
  }
  for (const edit of value.edits) {
    if (edit.before !== null || !/\.(?:c|cc|cpp|cxx)$/i.test(edit.path || '')) continue
    const repo = record.repositories.find(item => item.repo_id === edit.repo_id)
    const rules = repo?.harness?.cmake_rules
    if (!Array.isArray(rules) || !rules.length) continue
    const normalized = posixPath(edit.path)
    const covering = rules
      .filter(rule => rule.directory === '.' || normalized.startsWith(`${rule.directory}/`))
      .sort((a, b) => b.directory.length - a.directory.length)[0]
    if (covering?.source_collection === 'explicit_list' && !editedByRepo.get(edit.repo_id)?.has(covering.path)) {
      throw serviceError(`新增源文件 ${normalized} 所在目录使用显式构建列表（${covering.path}），请在 edits 中同步接入构建文件`)
    }
  }
  return value
}

// Check each history row before either projecting it or passing it to the
// shared index. Older builds may omit optional fields and entire lists.
function validateListedBuild(build) {
  const row = value => value && typeof value === 'object' && !Array.isArray(value)
  const text = value => value == null || typeof value === 'string'
  const list = (value, check) => value == null || (Array.isArray(value) && value.every(check))
  const time = value => text(value) || Number.isFinite(value)
  if (!row(build) || !id(build.id) || typeof build.status !== 'string' || !build.status.trim()
    || Object.hasOwn(Object.prototype, build.status)
    || !time(build.created_at) || !time(build.updated_at) || !text(build.error) || !text(build.pipeline_url)
    || !list(build.notices, text)
    || !list(build.items, item => row(item) && id(item.run_id) && id(item.task_id) && text(item.name))
    || !list(build.repositories, repo => row(repo) && text(repo.repo_id) && text(repo.commit) && text(repo.base_commit)
      && text(repo.remote_branch) && text(repo.personal_branch)
      && list(repo.applied, item => row(item) && text(item.name) && list(item.files, text))
      && list(repo.failures, item => row(item) && text(item.name) && text(item.error)))) {
    throw serviceError('出包记录格式无效')
  }
  return build
}

// Retries reuse the original ID and created_at. A running retry must stay
// visible even before its first save. Do not move receipts to another build.
function newerAttempt(candidate, current) {
  if (!current) return true
  const running = activeBuildStates.has(candidate.status)
  if (running !== activeBuildStates.has(current.status)) return running
  const timestamp = value => typeof value === 'number' ? value : Date.parse(value)
  const when = item => timestamp(item.updated_at) || timestamp(item.created_at) || 0
  return when(candidate) > when(current)
}

// Only project fixed labels. Legacy errors and diagnostics can include commands
// and credentials and don't establish a phase when one wasn't recorded.
const generatorFailures = new Map([
  ['process_exit', '执行器进程已退出'], ['process_error', '执行器进程异常'],
  ['connection', '执行器连接失败'], ['session_error', '执行器会话异常'],
])

function taskFailure(task) {
  if (!['failed', 'interrupted', 'cancelled'].includes(task.status)) return {}
  const phase = task.failure_phase
  const failure = {}
  if (activeStates.has(phase) || phase === 'validating') failure.failure_phase = phase
  if (task.status === 'interrupted') failure.failure_reason = '打桩任务已中断'
  else if (task.status === 'cancelled') failure.failure_reason = '打桩任务已停止'
  else if (phase === 'preparing') failure.failure_reason = '未能准备源码副本'
  else if (phase === 'validating') failure.failure_reason = '生成结果未通过补丁验收'
  else if (phase === 'generating') failure.failure_reason = generatorFailures.get(task.diagnostic?.kind) || '未能生成补丁'
  else failure.failure_reason = '打桩任务未完成'
  return failure
}

function buildProgress(build) {
  const repos = build.repositories || []
  const progress = {
    repository_count: repos.length,
    pushed_count: build.status === 'pushed' ? repos.length : repos.filter(repo => repo.pushed === true).length,
  }
  // Only expose a known repository identifier, never a path or a push target.
  const current = repos.find(repo => repo.repo_id && repo.repo_id === build.current_repository && !repo.pushed)
  if (current && build.status === 'pushing') progress.current_repository = current.repo_id
  if (!['failed', 'interrupted', 'cancelled'].includes(build.status)) return progress
  const problem = repos.find(repo => repo.repo_id && repo.repo_id === build.failure_repository)
    || (build.failure_kind === 'patch_mismatch' && repos.find(repo => repo.failures?.length))
  if (problem?.repo_id) progress.failure_repository = problem.repo_id
  if (build.failure_kind === 'patch_mismatch' && isConflictLine(build.conflict_line)) progress.conflict_line = build.conflict_line
  if (activeBuildStates.has(build.failure_phase)) progress.failure_phase = build.failure_phase
  if (repos.some(repo => !repo.pushed && repo.push_result === 'unconfirmed')) progress.failure_reason = '推送结果待确认'
  else if (build.status === 'interrupted') progress.failure_reason = '出包任务已中断'
  else if (build.status === 'cancelled') progress.failure_reason = '出包任务已停止'
  else if (build.failure_kind === 'patch_mismatch') progress.failure_reason = '有补丁未能合入本次出包'
  else if (build.failure_kind === 'rejected') progress.failure_reason = '远端拒绝了本次推送'
  else if (progress.failure_phase === 'composing') progress.failure_reason = '补丁合成失败'
  else if (progress.failure_phase === 'pushing') progress.failure_reason = '推送阶段未完成'
  else progress.failure_reason = '出包任务未完成'
  return progress
}

function pointFields({ run_id, task_id, result_sha256, point_manifest, active_point_ids, point_revision, affected_case_keys }) {
  return { run_id, task_id, ...(result_sha256 && { result_sha256 }), ...(point_manifest && { point_manifest }),
    ...(active_point_ids && { active_point_ids, point_revision, affected_case_keys }) }
}

function buildSummaryForTask(build) {
  if (!build || build.status === 'unreadable') return null
  const branch = [...new Set((build.repositories || []).map(repo => repo.remote_branch || repo.personal_branch).filter(Boolean))].join('、')
  const commits = (build.repositories || []).filter(repo => repo.commit).map(repo => ({ repo_id: repo.repo_id, commit: repo.commit }))
  return {
    build_id: build.id,
    status: build.status,
    created_at: build.created_at,
    updated_at: build.updated_at,
    pushed: build.status === 'pushed',
    branch,
    commits,
    pipeline_url: build.pipeline_url || '',
    error: build.error || null,
  }
}

function taskSummary(task, { latestBuild = null, latestPushedBuild = null, overview = false } = {}) {
  if (task.status === 'unreadable') return task
  const latest = task.build_unavailable || (task.point_state?.revised && !task.point_state.active_point_ids.length)
    ? new Map() : latestBuildVerifications(task, latestPushedBuild?.build_id)
  const verified = [...latest.values()].filter(isVerifiedExecution)
  const repoIds = (task.repositories || []).length
    ? task.repositories.map(repo => repo.repo_id)
    : (task.source_repositories || []).map(repo => repo.repo_id)
  const common = {
    id: task.id, run_id: task.run_id, name: task.name || task.cases?.[0]?.title || '', status: task.status, ...taskFailure(task),
    created_at: task.created_at, updated_at: task.updated_at,
    ...(task.point_state && { point_state: task.point_state }),
    ...(task.build_unavailable && { build_unavailable: true, unavailable_build_id: task.unavailable_build_id }),
    case_count: task.point_state?.revised ? task.point_state.eligible_case_keys.length : task.case_keys?.length ?? 0,
    point_count: task.point_state?.revised ? task.point_state.active_point_ids.length : task.result?.points?.length ?? 0,
    repo_ids: repoIds,
    result_saved: Boolean(task.result_saved),
    includable: Boolean(task.result_saved && task.generation_complete !== false && ['ready', 'pushed'].includes(task.status) &&
      (!task.point_state?.revised || task.point_state.active_point_ids.length)),
    passed_count: verified.filter(item => item.result === 'passed').length,
    verified_count: verified.length,
    infra_error_count: [...latest.values()].filter(item => item.execution_status === 'infra_error').length,
  }
  if (overview) return common
  return {
    ...common, error: task.error, schema_version: task.schema_version,
    delivery_mode: normalizeDeliveryMode(task.delivery_mode),
    build_variant: normalizeBuildVariant(task.build_variant),
    replace_files: normalizeReplaceFiles(task.result?.delivery?.replace_files),
    marker_strings: extractMarkerStrings(task),
    result_sha256: task.result_sha256 || null,
    base_commits: Object.fromEntries((task.repositories || []).map(repo => [repo.repo_id, repo.base_commit || null])),
    analysis_commits: Object.fromEntries(
      ((task.repositories || []).length ? task.repositories : (task.source_repositories || []))
        .map(repo => [repo.repo_id, repo.analysis_commit ?? null]),
    ),
    latest_build: latestBuild,
    latest_pushed_build: latestPushedBuild,
    ...(task.latest_rollback && { latest_rollback: task.latest_rollback }),
  }
}

function validateHttpPipelineUrl(value) {
  const url = String(value || '').trim()
  if (url) {
    let parsed
    try { parsed = new URL(url) } catch { throw serviceError('请输入完整的构建流水线 HTTP/HTTPS 地址') }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw serviceError('流水线地址需使用 HTTP/HTTPS，且不能包含账号密码')
  }
  return url
}

export class FaultInjectionService {
  constructor({ generate, git = injectionGit, validateModel, budget } = {}) {
    this.budget = injectionBudgetOverrides(budget)
    this.validateModel = validateModel
    this.generate = generate
    this.git = git
    this.history = new HistoricalPoints({ git, apply: applyFileEditsToText, applyEdits: applyInjectionEdits, readSafe: readSafeRepoFile })
    this.active = new Map()
    this.summaries = new WorkspaceSummaries()
    this.queues = new Map()
    this.branchQueues = new Map()
  }
  key(dataRoot, runId, taskId) { return JSON.stringify([path.resolve(dataRoot), runId, taskId]) }
  buildKey(dataRoot, buildId) { return JSON.stringify([path.resolve(dataRoot), '__build__', buildId]) }
  async directory(dataRoot, runId, taskId) {
    if (!id(runId) || (taskId != null && !id(taskId))) throw serviceError('打桩任务或 Run 标识无效')
    const root = await realpath(dataRoot)
    const base = path.join(root, '.pangea', 'fault-injection', runId, ...(taskId ? [taskId] : []))
    await mkdir(base, { recursive: true })
    if (!inside(root, await realpath(base))) throw serviceError('打桩任务目录越出数据目录')
    return base
  }
  async buildsRoot(dataRoot, { create = false } = {}) {
    const root = await realpath(dataRoot)
    const base = path.join(root, '.pangea', 'fault-injection-builds')
    if (create) {
      await mkdir(base, { recursive: true })
      if (!inside(root, await realpath(base))) throw serviceError('出包目录越出数据目录')
    } else if (!inside(root, base)) {
      throw serviceError('出包目录越出数据目录')
    }
    return base
  }
  async buildDirectory(dataRoot, buildId, { create = true } = {}) {
    if (!id(buildId)) throw serviceError('出包标识无效')
    const root = await realpath(dataRoot)
    const base = path.join(root, '.pangea', 'fault-injection-builds', buildId)
    if (create) {
      await mkdir(base, { recursive: true })
      if (!inside(root, await realpath(base))) throw serviceError('出包目录越出数据目录')
    } else if (!inside(root, base)) {
      throw serviceError('出包目录越出数据目录')
    }
    return base
  }
  async save(directory, record) {
    record.updated_at = new Date().toISOString()
    // Derived projections must not become stale snapshots when a detail record is saved.
    const { latest_attempt, latest_rollback, point_state, failure_reason, build_unavailable, unavailable_build_id, ...persisted } = record
    if (Array.isArray(record.activity)) persisted.activity = record.activity.map(safeActivityEvent).filter(Boolean)
    await writeTaskStoreFile(path.join(directory, 'task.json'), JSON.stringify(persisted, null, 2) + '\n')
  }
  async saveBuild(directory, build) {
    build.updated_at = new Date().toISOString()
    const persisted = {
      ...build,
      repositories: (build.repositories || []).map(({ checkout, remote_url, ...repo }) => repo),
    }
    await writeTaskStoreFile(path.join(directory, 'build.json'), JSON.stringify(persisted, null, 2) + '\n')
    // Discovery hint only. Never recover an execution or a verdict from this file.
    if (build.status === 'pushed' && Array.isArray(build.items)) {
      const membership = { id: build.id, created_at: build.created_at,
        items: build.items.map(item => ({ run_id: item?.run_id, task_id: item?.task_id })) }
      await writeTaskStoreFile(path.join(directory, 'membership.json'), JSON.stringify(membership)).catch(() => {})
    }
  }
  async resolveSavedResultFile(directory) {
    const genDir = path.join(directory, 'generation')
    const resultFile = path.join(genDir, 'result.json')
    const authoredFile = path.join(genDir, 'authored-result.json')
    const statSafe = async file => {
      try { const st = await lstat(file); return st.isFile() && st.size > 0 ? st : null }
      catch (error) { if (error.code === 'ENOENT') return null; throw error }
    }
    const [rStat, aStat] = await Promise.all([statSafe(resultFile), statSafe(authoredFile)])
    if (rStat && aStat) return aStat.mtimeMs > rStat.mtimeMs ? authoredFile : resultFile
    if (rStat) return resultFile
    if (aStat) return authoredFile
    return null
  }
  async readBuild(dataRoot, buildId) {
    const directory = await this.buildDirectory(dataRoot, buildId, { create: false })
    const file = path.join(directory, 'build.json')
    const upgradeCommit = value => {
      if (value?.commit_config && typeof value.commit_config === 'object' && value.commit_config.mode === 'default' && !value.commit_config.explicit_default_mode) {
        const upgraded = { ...value.commit_config }
        delete upgraded.mode
        if (!upgraded.pattern) delete upgraded.pattern
        value.commit_config = normalizeCommitConfig(upgraded)
      }
      return value
    }
    let build = upgradeCommit(JSON.parse(await readFile(file, 'utf8')))
    if (build.id !== buildId) throw serviceError('出包记录身份不匹配')
    const key = this.buildKey(dataRoot, buildId)
    if (activeBuildStates.has(build.status) && !this.active.has(key)) {
      build = upgradeCommit(JSON.parse(await readFile(file, 'utf8')))
      if (build.id !== buildId) throw serviceError('出包记录身份不匹配')
      if (activeBuildStates.has(build.status) && !this.active.has(key)) {
        return projectActivity({ ...build, failure_phase: build.status, status: 'interrupted', error: '上次出包操作已中断，可重试本次出包' })
      }
    }
    const operation = this.active.get(key)
    if (operation && !activeBuildStates.has(build.status)) {
      const { failure_phase, failure_kind, failure_repository, conflict_line, ...retry } = build
      return projectActivity({ ...retry, status: operation.status, error: null }, operation)
    }
    return projectActivity(build, operation)
  }
  async listBuilds(dataRoot, { onlyBuildId, overview = false } = {}) {
    const base = await this.buildsRoot(dataRoot, { create: false })
    let entries
    try { entries = await readdir(base, { withFileTypes: true }) }
    catch (error) { if (error.code === 'ENOENT') return []; throw error }
    const dirs = entries.filter(item => (!onlyBuildId || item.name === onlyBuildId) && item.isDirectory() && id(item.name))
    const builds = await mapRecords(dirs, async ({ name }) => {
      try {
        if (!overview) return validateListedBuild(await this.readBuild(dataRoot, name))
        const file = path.join(base, name, 'build.json')
        return await this.summaries.read(file, async () => {
          const build = validateListedBuild(await this.readBuild(dataRoot, name))
          return {
            id: build.id, status: build.status, created_at: build.created_at, updated_at: build.updated_at,
            progress: buildProgress(build),
            ...(build.rollback && { rollback: { ...pointFields(build.rollback), operation: build.rollback.operation, point_ids: build.rollback.point_ids },
              ...(build.error && { error: build.error }) }),
            items: (build.items || []).map(pointFields),
            repositories: (build.repositories || []).map(({ repo_id, commit, personal_branch, remote_branch }) =>
              ({ repo_id, commit, personal_branch, remote_branch })),
          }
        }, { active: () => this.active.has(this.buildKey(dataRoot, name)) })
      } catch (error) {
        const hint = await missingBuildHeader(base, name).catch(() => null)
        if (!hint && error.code === 'ENOENT') return null
        return { id: name, status: 'unreadable', ...(hint && { items: hint.items, created_at: hint.created_at }),
          error: overview ? '出包记录不可读' : `出包记录不可读：${error.message}` }
      }
    })
    return builds.filter(Boolean).sort(newestFirst)
  }
  async taskBuildIndex(dataRoot, options) {
    let builds = []
    try { builds = await this.listBuilds(dataRoot, options) } catch { /* Details remain available if build storage is unavailable. */ }
    return this.#indexBuilds(builds)
  }
  #indexBuilds(builds, overview = false) {
    const latestAny = new Map(), latestPushed = new Map(), pushedBuilds = new Map()
    const latestAttempt = new Map(), latestRollback = new Map(), versions = new Map()
    const unavailable = new Map()
    let unknownSource = false
    for (const build of builds) {
      if (build.status === 'unreadable') {
        if (!build.items?.length) unknownSource = true
        for (const item of build.items || []) {
          const key = `${item.run_id}\0${item.task_id}`
          if (!latestPushed.has(key) && !unavailable.has(key)) unavailable.set(key, build.id)
        }
        continue
      }
      const summary = buildSummaryForTask(build)
      if (!summary) continue
      const { error, pipeline_url, ...identity } = summary
      const attempt = { ...identity, ...(overview ? build.progress : buildProgress(build)) }
      indexPointVersions(build, versions)
      // Full removal has no live item. Partial changes also create a new verification version.
      if (id(build.rollback?.run_id) && id(build.rollback?.task_id)) {
        const key = `${build.rollback.run_id}\0${build.rollback.task_id}`
        if (newerAttempt(attempt, latestRollback.get(key))) latestRollback.set(key, { ...attempt, operation: build.rollback.operation,
          point_ids: build.rollback.point_ids, ...(error && { error }) })
      }
      if (!overview && build.activity?.length) attempt.activity = build.activity
      for (const item of Array.isArray(build.items) ? build.items : []) {
        const taskKey = `${item.run_id}\0${item.task_id}`
        if (!latestAny.has(taskKey)) latestAny.set(taskKey, summary)
        if (newerAttempt(attempt, latestAttempt.get(taskKey))) latestAttempt.set(taskKey, attempt)
        if (build.status === 'pushed') {
          if (!latestPushed.has(taskKey) && !unavailable.has(taskKey)) latestPushed.set(taskKey, summary)
          const list = pushedBuilds.get(taskKey) || []
          list.push(summary)
          pushedBuilds.set(taskKey, list)
        }
      }
    }
    return { builds, latestAny, latestPushed, pushedBuilds, latestAttempt, latestRollback, versions, unavailable, unknownSource }
  }
  async collectRecordedInjectionCommits(dataRoot, repoId, { includeRestore = false, limit = 64 } = {}) {
    const root = await realpath(dataRoot)
    const seen = new Map()
    const addCommit = (commit, source_type, source_id, base_commit) => {
      if (typeof commit === 'string' && /^[0-9a-f]{7,64}$/i.test(commit) && !seen.has(commit) && seen.size < limit) {
        seen.set(commit, { commit, source_type, source_id, base_commit })
      }
    }
    try {
      const buildsDir = path.join(root, '.pangea', 'fault-injection-builds')
      for (const entry of await readdir(buildsDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !id(entry.name)) continue
        try {
          const build = JSON.parse(await readFile(path.join(buildsDir, entry.name, 'build.json'), 'utf8'))
          if (build?.restore_baseline && !includeRestore) continue
          for (const repo of build?.repositories || []) {
            if (repo?.repo_id === repoId && repo.commit && repo.push_result !== 'unchanged') {
              const cleared = build?.restore_baseline || (build?.rollback && repo.applied?.length === 0)
              if (cleared && !includeRestore) continue
              addCommit(repo.commit, cleared ? 'restore_baseline' : 'build', entry.name, repo.base_commit)
            }
          }
        } catch {}
      }
    } catch {}
    try {
      const fiDir = path.join(root, '.pangea', 'fault-injection')
      for (const runEntry of await readdir(fiDir, { withFileTypes: true })) {
        if (!runEntry.isDirectory() || !id(runEntry.name)) continue
        try {
          for (const taskEntry of await readdir(path.join(fiDir, runEntry.name), { withFileTypes: true })) {
            if (!taskEntry.isDirectory() || !id(taskEntry.name)) continue
            try {
              const task = JSON.parse(await readFile(path.join(fiDir, runEntry.name, taskEntry.name, 'task.json'), 'utf8'))
              for (const repo of task?.repositories || []) {
                if (repo?.repo_id === repoId && repo.commit) addCommit(repo.commit, 'legacy_task', taskEntry.name, repo.base_commit)
              }
            } catch {}
          }
        } catch {}
      }
    } catch {}
    return [...seen.values()]
  }
  async findAncestorInjectionCommits(dataRoot, repoId, sourcePath, headCommit, signal) {
    const recorded = await this.collectRecordedInjectionCommits(dataRoot, repoId)
    if (!recorded.length || !headCommit) return []
    const matched = []
    for (const item of recorded) {
      signal?.throwIfAborted?.()
      if (item.commit === headCommit) { matched.push(item); continue }
      try {
        if (await this.git(sourcePath, ['merge-base', item.commit, headCommit], signal) === item.commit) matched.push(item)
      } catch {
        signal?.throwIfAborted?.()
      }
    }
    return matched
  }
  async #readTaskRecord(dataRoot, runId, taskId, directory, { overview = false, preview = false } = {}) {
    // Tasks written before result_saved existed (or aborted right after result.json
    // landed on disk) still expose their saved result for revalidate / reuse.
    const withSavedResult = async value => {
      if (overview) return value
      const savedFile = await this.resolveSavedResultFile(directory)
      if (savedFile) {
        value.result_saved = true
        if (!value.result_sha256) value.result_sha256 = hash(await readFile(savedFile))
      }
      return value
    }
    let record = await withSavedResult(JSON.parse(await readFile(path.join(directory, 'task.json'), 'utf8')))
    if (record.id !== taskId || record.run_id !== runId) throw serviceError('打桩任务身份不匹配')
    if (activeStates.has(record.status) && !this.active.has(this.key(dataRoot, runId, taskId))) {
      // Completion publishes its terminal record before removing the operation.
      // Our first asynchronous read may have observed the preceding generation.
      record = await withSavedResult(JSON.parse(await readFile(path.join(directory, 'task.json'), 'utf8')))
      if (record.id !== taskId || record.run_id !== runId) throw serviceError('打桩任务身份不匹配')
      if (activeStates.has(record.status) && !this.active.has(this.key(dataRoot, runId, taskId))) {
        record = { ...record, failure_phase: record.status, status: 'interrupted', error: '上次操作已中断；可重新生成，已保存的结果仍可复用' }
      }
    } else {
      const operation = this.active.get(this.key(dataRoot, runId, taskId))
      if (operation && !activeStates.has(record.status)) record = { ...record, status: operation.status }
    }
    return overview ? record : projectActivity(record, this.active.get(this.key(dataRoot, runId, taskId)), preview)
  }
  async read(dataRoot, runId, taskId, { buildIndex = null, activityBuildId, recognizeLegacy = !buildIndex } = {}) {
    const directory = await this.directory(dataRoot, runId, taskId)
    const raw = await this.#readTaskRecord(dataRoot, runId, taskId, directory, { preview: !buildIndex })
    const { failure_phase, failure_reason, ...record } = raw
    // Scope the queue inspector to its selected attempt. Reading all builds
    // every second would compete with both the UI and the active writer.
    if (activityBuildId !== undefined) {
      const build = activityBuildId ? await this.readBuild(dataRoot, activityBuildId) : null
      buildIndex = this.#indexBuilds(build ? [build] : [])
    }
    const index = buildIndex || await this.taskBuildIndex(dataRoot)
    const taskKey = `${runId}\0${taskId}`
    const latestPushed = index.latestPushed.get(taskKey) || null
    const latestAny = index.latestAny.get(taskKey) || null
    const unavailable = index.unavailable?.get(taskKey)
    if (unavailable || index.unknownSource) {
      record.build_unavailable = true
      record.unavailable_build_id = unavailable || ''
    }
    record.latest_pushed_build = latestPushed
    record.latest_build = unavailable ? null : latestPushed || latestAny
    record.latest_attempt = index.latestAttempt?.get(taskKey) || null
    if (index.latestRollback?.has(taskKey)) record.latest_rollback = index.latestRollback.get(taskKey)
    record.pushed_builds = index.pushedBuilds?.get(taskKey) || []
    const version = index.versions?.get(taskKey)
    record.point_state = pointState(record, version)
    if (recognizeLegacy && historicalTask(record)) {
      await this.history.identify(directory, record, version, () => this.#savedResult(directory, record))
    }
    return { ...record, ...taskFailure(raw) }
  }
  async list(dataRoot, runId, { buildIndex = null } = {}) {
    const directory = await this.directory(dataRoot, runId)
    const index = buildIndex || await this.taskBuildIndex(dataRoot)
    const records = []
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (!item.isDirectory() || !id(item.name)) continue
      try { records.push(await this.read(dataRoot, runId, item.name, { buildIndex: index })) }
      catch (error) {
        if (error.code === 'ENOENT') continue
        // One damaged record must not hide the other tasks of the same Run.
        records.push({ id: item.name, run_id: runId, status: 'unreadable', error: `记录不可读：${error.message}` })
      }
    }
    return records.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
  }
  async listAll(dataRoot) {
    return this.#workspaceTasks(dataRoot, await this.taskBuildIndex(dataRoot), false)
  }
  async listWorkspace(dataRoot, { overview = false } = {}) {
    // Both columns must refer to the same build snapshot, even during a push.
    const builds = await this.listBuilds(dataRoot, { overview })
    const tasks = await this.#workspaceTasks(dataRoot, this.#indexBuilds(builds, overview), overview)
    return { tasks, builds }
  }
  async #workspaceTasks(dataRoot, index, overview) {
    const root = await realpath(dataRoot)
    const base = path.join(root, '.pangea', 'fault-injection')
    const directories = async dir => {
      try {
        if (!inside(root, await realpath(dir))) throw serviceError('打桩任务目录越出数据目录')
        const entries = await readdir(dir, { withFileTypes: true })
        return entries.filter(entry => entry.isDirectory() && id(entry.name))
      } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
      }
    }
    const runs = await mapRecords(await directories(base), async ({ name: runId }) => {
      const entries = await directories(path.join(base, runId))
      return entries.map(({ name: taskId }) => ({ runId, taskId }))
    })
    const tasks = await mapRecords(runs.flat(), async ({ runId, taskId }) => {
      try {
        const taskKey = `${runId}\0${taskId}`
        const latestPushedBuild = index.latestPushed.get(taskKey) || null
        const unavailable = index.unavailable?.get(taskKey)
        const latestBuild = unavailable ? null : latestPushedBuild || index.latestAny.get(taskKey) || null
        if (!overview) {
          const task = await this.read(dataRoot, runId, taskId, { buildIndex: index })
          return taskSummary(task, { latestBuild, latestPushedBuild })
        }
        const directory = path.join(base, runId, taskId)
        // A new push changes which verification receipts count, even if the
        // task itself did not change. Attach changing build labels after lookup.
        const row = await this.summaries.read(path.join(directory, 'task.json'), async () => {
          const task = await this.#readTaskRecord(dataRoot, runId, taskId, directory, { overview })
          if (typeof task.status !== 'string' || !task.status || task.status === 'unreadable') throw serviceError('记录不可读')
          if (unavailable || index.unknownSource) {
            task.build_unavailable = true
            task.unavailable_build_id = unavailable || ''
          }
          task.point_state = pointState(task, index.versions.get(taskKey), false)
          const summary = taskSummary(task, { latestPushedBuild, overview })
          if (typeof summary.name !== 'string' || summary.repo_ids.some(id => id != null && typeof id !== 'string')) {
            throw serviceError('记录不可读')
          }
          return { ...summary, generation_complete: task.generation_complete }
        }, { revision: JSON.stringify([index.versions.get(taskKey)?.build_id, latestPushedBuild?.build_id, unavailable, index.unknownSource]), active: () => this.active.has(this.key(dataRoot, runId, taskId)) })
        // Legacy files may have landed independently of task.json. Recheck
        // presence on refresh, without hashing the full result on the list page.
        const { generation_complete, ...summary } = row
        if (!summary.result_saved && generation_complete !== false && ['ready', 'pushed'].includes(summary.status)) {
          summary.result_saved = summary.includable = Boolean(await this.resolveSavedResultFile(directory))
        }
        return { ...summary, latest_build: latestBuild, latest_pushed_build: latestPushedBuild,
          ...(index.latestRollback.has(taskKey) && { latest_rollback: index.latestRollback.get(taskKey) }),
          latest_attempt: index.latestAttempt.get(taskKey) || null }
      } catch (error) {
        if (error.code === 'ENOENT') return null
        return { id: taskId, run_id: runId, status: 'unreadable', error: overview ? '记录不可读' : `记录不可读：${error.message}` }
      }
    })
    return tasks.filter(Boolean).sort(newestFirst)
  }
  async configurePipeline(dataRoot, runId, taskId, value) {
    const url = validateHttpPipelineUrl(value)
    const save = async () => {
      let task
      if (taskId) {
        task = await this.read(dataRoot, runId, taskId)
        task.pipeline_url = url
        await this.save(await this.directory(dataRoot, runId, taskId), task)
      }
      await writeTaskStoreFile(path.join(await this.directory(dataRoot, runId), 'pipeline.json'), JSON.stringify({ pipeline_url: url }))
      return { pipeline_url: url, task }
    }
    return taskId ? this.exclusive(dataRoot, runId, taskId, save) : save()
  }
  async configureBuildPipeline(dataRoot, buildId, value) {
    const url = validateHttpPipelineUrl(value)
    const buildsBase = await this.buildsRoot(dataRoot, { create: true })
    await writeTaskStoreFile(path.join(buildsBase, 'pipeline.json'), JSON.stringify({ pipeline_url: url }) + '\n')
    if (!buildId) return { pipeline_url: url, build: null }
    return this.buildExclusive(dataRoot, buildId, async () => {
      const build = await this.readBuild(dataRoot, buildId)
      build.pipeline_url = url
      await this.saveBuild(await this.buildDirectory(dataRoot, buildId), build)
      return { pipeline_url: url, build }
    })
  }
  async commitDefaultsPath(dataRoot) {
    const root = await realpath(dataRoot)
    const dir = path.join(root, '.pangea', 'fault-injection')
    await mkdir(dir, { recursive: true })
    if (!inside(root, await realpath(dir))) throw serviceError('打桩任务目录越出数据目录')
    return path.join(dir, 'commit-defaults.json')
  }
  async readCommitDefaults(dataRoot) {
    try {
      const parsed = JSON.parse(await readFile(await this.commitDefaultsPath(dataRoot), 'utf8'))
      if (parsed && typeof parsed === 'object' && parsed.mode === 'default' && !parsed.explicit_default_mode) {
        delete parsed.mode
        if (!parsed.pattern) delete parsed.pattern
      }
      return normalizeCommitConfig(parsed)
    } catch (error) {
      if (error.code === 'ENOENT') return normalizeCommitConfig({})
      throw error
    }
  }
  async saveCommitDefaults(dataRoot, config) {
    const normalized = normalizeCommitConfig(config, await this.readCommitDefaults(dataRoot))
    const reusable = {
      mode: normalized.mode,
      ...(normalized.explicit_default_mode ? { explicit_default_mode: true } : {}),
      template: normalized.template,
      issue: normalized.issue,
      author: normalized.author,
      reviewer: normalized.reviewer,
      pattern: normalized.pattern,
    }
    await writeTaskStoreFile(await this.commitDefaultsPath(dataRoot), JSON.stringify(reusable, null, 2) + '\n')
    return normalized
  }
  async resolveSuggestedCheckoutRef(sourcePath, { remote = 'origin', personalBranch = '', analysisCommit = null, signal = undefined } = {}) {
    if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote)) {
      try {
        const ref = await this.git(sourcePath, ['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`], signal)
        const prefix = `refs/remotes/${remote}/`
        const branch = ref.startsWith(prefix) ? ref.slice(prefix.length) : ''
        if (branch && branch !== personalBranch) return branch
      } catch (error) {
        if (signal?.aborted) throw error
      }
    }
    return analysisCommit ? String(analysisCommit) : ''
  }
  async inspectRepositoryStatus(dataRoot, repoId, { analysisCommit = null, runId = null } = {}) {
    const settings = await readRepositorySettings(dataRoot, repoId)
    const sourcePath = settings.git_path || path.join(dataRoot, 'repositories', repoId)
    let source
    try { source = await inspectSource(sourcePath) } catch (error) { source = { kind: 'unavailable', error: error.message } }
    const personalBranch = settings.personal_branch || ''
    const remoteBranch = settings.remote_branch || personalBranch || ''
    const remote = settings.remote || 'origin'
    const currentBranch = source.kind === 'git' ? (source.branch || '') : ''
    const headEqualsPersonalBranch = Boolean(source.kind === 'git' && personalBranch && currentBranch && currentBranch === personalBranch)
    const protectedBranchError = personalBranch ? (protectedBranchReason(personalBranch) || protectedBranchReason(remoteBranch) || '') : ''
    const resolvedSourcePath = source.path || sourcePath
    const defaultBranch = source.kind === 'git' ? await readRemoteDefaultBranch(resolvedSourcePath, remote) : ''
    const suggestedCheckoutRef = source.kind === 'git'
      ? ((defaultBranch && defaultBranch !== personalBranch) ? defaultBranch : (analysisCommit ? String(analysisCommit) : ''))
      : ''
    const suggestedCheckoutCommand = suggestedCheckoutRef ? `git -C "${resolvedSourcePath}" checkout ${suggestedCheckoutRef}` : ''
    let comparison = { available: false, changed_count: 0, files: [] }
    if (source.kind === 'git' && runId) {
      try { comparison = await compareSnapshot(resolvedSourcePath, 'HEAD', path.join(dataRoot, 'runs', runId, 'inputs', 'source', repoId)) }
      catch (error) { comparison = { available: false, error: error.message } }
    }
    const injectionCommitsInHead = source.kind === 'git' && source.commit
      ? await this.findAncestorInjectionCommits(dataRoot, repoId, resolvedSourcePath, source.commit)
      : []
    return {
      repo_id: repoId,
      source_path: sourcePath,
      base_ref: settings.sync_branch,
      sync_branch: settings.sync_branch,
      auto_sync: settings.auto_sync,
      current_branch: currentBranch,
      personal_branch: personalBranch,
      remote_branch: remoteBranch,
      remote,
      default_branch: defaultBranch,
      suggested_checkout_ref: suggestedCheckoutRef,
      suggested_checkout_command: suggestedCheckoutCommand,
      head_equals_personal_branch: headEqualsPersonalBranch,
      protected_branch_error: protectedBranchError,
      injection_commits_in_head: injectionCommitsInHead,
      analysis_commit: analysisCommit,
      source,
      ...(runId ? { comparison } : {}),
      linked: Boolean(settings.git_path),
      project_pipeline_configured: Object.hasOwn(settings, 'pipeline_url'),
      pipeline_url: settings.pipeline_url || '',
    }
  }
  async defaults(dataRoot, run) {
    const progressFile = path.join(dataRoot, 'runs', run.run_id, 'progress.json')
    let progress = {}
    try { progress = JSON.parse(await readFile(progressFile, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
    let contract = {}
    try { contract = JSON.parse(await readFile(path.join(dataRoot, 'runs', run.run_id, 'inputs', 'task-contract.json'), 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
    const repos = run.source_snapshot?.repositories?.length ? run.source_snapshot.repositories : (run.repositories ?? []).map(repo_id => ({ repo_id }))
    let pipeline = {}
    try { pipeline = JSON.parse(await readFile(path.join(await this.directory(dataRoot, run.run_id), 'pipeline.json'), 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
    const commit_config = await this.readCommitDefaults(dataRoot)
    const repositories = []
    // The frozen manifest can also contain independent test-tool references.
    // With related repositories only the primary repository is a write target.
    const hasRelated = contract.related_repositories?.length || run.related_repositories?.length
    const primary = contract.repository ?? run.repository
    for (const repo of repos) {
      if (hasRelated && repo.repo_id !== primary) continue
      repositories.push(await this.inspectRepositoryStatus(dataRoot, repo.repo_id, {
        analysisCommit: repo.git?.commit ?? repo.git?.head ?? null,
        runId: run.run_id,
      }))
    }
    const projectPipeline = repositories.find(repo => repo.project_pipeline_configured)
    return { pipeline_url: projectPipeline ? projectPipeline.pipeline_url : pipeline.pipeline_url || '',
      budget_defaults: resolveInjectionBudget({}, this.budget),
      budget_auto_tools: this.budget.softToolCalls === undefined,
      provider_id: contract.model_settings?.provider ?? progress.model_settings?.provider ?? '', agent_model: contract.model_id ?? progress.model_id ?? '', commit_config, repositories }
  }

  async previewBaseline(dataRoot, run, input) {
    const defaults = await this.defaults(dataRoot, run)
    const known = new Map(defaults.repositories.map(repo => [repo.repo_id, repo]))
    const repositories = []
    for (const { repo_id: repoId } of input.repositories || defaults.repositories) {
      const repo = known.get(repoId)
      if (!repo) throw serviceError('请选择当前分析的源码仓库')
      if (repo.source.kind !== 'git') throw serviceError(repo.source.error || repoId + ' 是普通目录，请先关联 Git 仓库')
      const { sync, store } = await this.synchronizedPreview(dataRoot, repoId)
      const comparison = await compareSnapshot(store, sync.base_commit, path.join(dataRoot, 'runs', run.run_id, 'inputs', 'source', repoId))
      repositories.push({ ...repo, ...sync, base_ref: sync.base_commit, comparison })
    }
    return repositories
  }
  async inspectReuse(dataRoot, run, taskId, { input, defaults } = {}) {
    const previous = await this.read(dataRoot, run.run_id, taskId)
    const known = defaults ?? await this.defaults(dataRoot, run)
    const blockers = [], reasons = []
    const file = await this.resolveSavedResultFile(await this.directory(dataRoot, run.run_id, taskId))
    const sha256 = file ? hash(await readFile(file)) : null
    if (activeStates.has(previous.status)) blockers.push('请先停止当前任务')
    if (!sha256 || previous.result_sha256 !== sha256) blockers.push('已保存的生成结果缺失或摘要不一致')
    const keys = input?.case_keys ?? previous.case_keys
    const sameKeys = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every(key => b.includes(key))
    if (!sameKeys(keys, previous.case_keys)) blockers.push('用例范围与原任务不一致')
    const caseHashes = keys.map(key => {
      const current = (run.details?.test_cases ?? []).filter(item => caseIdentity(item) === key)
      const old = previous.cases.filter(item => caseIdentity(item) === key)
      if (current.length !== 1 || old.length !== 1) {
        blockers.push('用例缺失或身份重复 · ' + key)
        return null
      }
      const digest = caseContentHash(current[0])
      if (digest !== (old[0].content_hash || caseContentHash(old[0]))) reasons.push('用例内容已变化 · ' + key)
      return digest
    })
    const original = previous.source_repositories
    const repoIds = (input?.repositories ?? (input ? known.repositories : original)).map(repo => repo.repo_id)
    if (!sameKeys(repoIds, original.map(repo => repo.repo_id))) blockers.push('仓库范围与原任务不一致')
    const repositories = []
    for (const repo of original) {
      const current = known.repositories.find(item => item.repo_id === repo.repo_id)?.source
      const old = previous.repositories.find(item => item.repo_id === repo.repo_id)
      if (!current?.commit || !current.path) blockers.push(repo.repo_id + ' 当前 Git 基线不可用')
      else if (current.path !== (old?.source_path || repo.source?.path || repo.source_path)) blockers.push(repo.repo_id + ' 仓库路径已改变')
      if (!old?.base_commit) reasons.push(repo.repo_id + ' 缺少原基线')
      const entry = { repo_id: repo.repo_id, path: current?.path, before: old?.base_commit, dirty: current?.dirty }
      if (!blockers.length) {
        const { sync, revision } = await this.synchronizedPreview(dataRoot, repo.repo_id)
        entry.after = sync.base_commit
        entry.sync_revision = revision
      }
      repositories.push(entry)
    }
    const delivery_mode = normalizeDeliveryMode((input ?? previous).delivery_mode)
    const build_variant = normalizeBuildVariant((input ?? previous).build_variant)
    if (delivery_mode !== normalizeDeliveryMode(previous.delivery_mode) ||
        build_variant !== normalizeBuildVariant(previous.generated_variant ?? previous.build_variant)) reasons.push('交付形态或构建变体已变化')
    const plan = { case_keys: keys, repositories, delivery_mode, build_variant, blockers, reasons,
      can_reuse: !blockers.length && !reasons.length, can_reference: !blockers.length }
    return { ...plan, revision: hash(JSON.stringify([run.run_id, taskId, plan, caseHashes, sha256])), sha256 }
  }
  async start({ dataRoot, run, input, cwd }, { requireReceipt = true } = {}) {
    const keys = input.case_keys
    const cases = run.details?.test_cases ?? []
    if (!Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length) throw serviceError('请选择需要打桩的用例')
    const budget = injectionBudgetOverrides(input.budget)
    const limits = resolveInjectionBudget({ case_keys: keys }, this.budget, budget)
    if (limits.hardDurationMs <= limits.softDurationMs) throw serviceError('打桩总时长上限必须大于探索时长')
    const selected = keys.map(key => {
      const matches = cases.filter(item => caseIdentity(item) === key)
      if (matches.length !== 1) throw serviceError(`用例不存在或身份重复：${key}`)
      return { ...matches[0], case_key: key, content_hash: caseContentHash(matches[0]) }
    })
    const defaults = await this.defaults(dataRoot, run)
    const repositories = input.repositories ?? defaults.repositories
    const known = new Map(defaults.repositories.map(repo => [repo.repo_id, repo]))
    if (!Array.isArray(repositories) || !repositories.length || new Set(repositories.map(repo => repo.repo_id)).size !== repositories.length
      || repositories.some(repo => !known.has(repo.repo_id))) throw serviceError('请选择当前 Run 的源码仓库')
    const selectedRepositories = repositories.map(repo => {
      if (!isRepositoryId(repo.repo_id)) throw serviceError('仓库标识无效')
      const configured = known.get(repo.repo_id)
      if (configured.personal_branch) {
        const forbidden = protectedBranchReason(configured.personal_branch) || protectedBranchReason(configured.remote_branch)
        if (forbidden) throw serviceError(`${repo.repo_id}：${forbidden}。请在项目配置改选个人开发分支`)
      }
      return { ...configured }
    })
    // A saved result of an earlier task in this Run: either applied as-is (reuse,
    // no model call) or handed to the generator as a starting point (reference).
    const savedResult = async (taskId, label) => {
      if (taskId == null || taskId === '') return null
      if (!id(taskId)) throw serviceError(`${label}任务标识无效`)
      const file = await this.resolveSavedResultFile(await this.directory(dataRoot, run.run_id, taskId))
      if (!file) throw serviceError(`${label}任务没有已保存的生成结果，请重新生成`)
      const plan = await this.inspectReuse(dataRoot, run, taskId, { input, defaults })
      if (input.reuse_revision && input.reuse_revision !== plan.revision) throw serviceError('复用条件已变化，请重新核对', 409)
      if (!plan.can_reference || (input.reuse_task_id && !plan.can_reuse)) throw serviceError([...plan.blockers, ...plan.reasons].join('；'), 409)
      return { task_id: taskId, file, sha256: plan.sha256,
        sync_revisions: Object.fromEntries(plan.repositories.map(repo => [repo.repo_id, repo.sync_revision])) }
    }
    const reused = await savedResult(input.reuse_task_id, '复用')
    const reference = reused ? null : await savedResult(input.reference_task_id, '参考')
    const providerId = input.provider_id || defaults.provider_id
    let model = input.agent_model ?? defaults.agent_model
    // Reuse never starts the generator, so an unavailable model must not block it.
    if (this.validateModel && !reused) {
      try { model = await this.validateModel({ providerId, model, cwd, catalogId: input.agent_catalog_id, requireReceipt }) }
      catch (error) { throw serviceError(error.message) }
    }
    if (!providerId || !model) throw serviceError('请选择打桩执行器和模型')
    let contractVersion = 3
    if (reused) {
      try {
        const reusedTask = JSON.parse(await readFile(path.join(await this.directory(dataRoot, run.run_id, reused.task_id), 'task.json'), 'utf8'))
        if (Number.isInteger(reusedTask?.generation_contract_version) && reusedTask.generation_contract_version < 3) {
          contractVersion = reusedTask.generation_contract_version
        }
      } catch {}
    }
    const taskId = randomUUID(), directory = await this.directory(dataRoot, run.run_id, taskId)
    const record = { schema_version: 3, generation_contract_version: contractVersion, id: taskId, run_id: run.run_id, status: 'preparing', created_at: new Date().toISOString(),
      name: String(input.name || selected[0].title || '打桩任务').slice(0, 100), pipeline_url: defaults.pipeline_url || '',
      delivery_mode: normalizeDeliveryMode(input.delivery_mode),
      build_variant: normalizeBuildVariant(input.build_variant),
      generated_variant: normalizeBuildVariant(input.build_variant),
      branch: [...new Set(selectedRepositories.map(repo => repo.personal_branch).filter(Boolean))].join('、'),
      case_keys: keys, cases: selected, budget,
      analysis_context: run.analysis_context ?? extractAnalysisContext(run, selected), repositories: [], source_repositories: selectedRepositories,
      provider_id: providerId, agent_model: model, agent_catalog_id: input.agent_catalog_id || null,
      baseline_acknowledged: input.baseline_acknowledged === true, instructions: String(input.instructions || ''),
      result: null, result_saved: false, result_sha256: null, generation_complete: false, verification: [], build: {}, error: null,
      reused_from: reused, reference_from: reference ? { ...reference, error: String(input.reference_error || '').slice(0, 1500) } : null, telemetry: null, notices: [] }
    if (!record.provider_id || !record.agent_model) throw serviceError('请选择打桩执行器和模型，可复用本次分析的设置')
    const controller = new AbortController(), key = this.key(dataRoot, run.run_id, taskId)
    addActivity(record, 'preparing', 'running', '准备源码副本')
    const operation = { controller, done: null, status: 'generating', activity: record.activity }
    this.active.set(key, operation)
    const published = this.save(directory, record)
    operation.done = published.then(() => this.prepareAndGenerate({ dataRoot, directory, record, cwd, signal: controller.signal, limits }))
      .catch(async error => {
        record.failure_phase = record.status === 'generating' && record.result_saved ? 'validating' : record.status
        record.status = controller.signal.aborted ? 'cancelled' : 'failed'
        record.diagnostic = error?.diagnostic ?? record.telemetry?.diagnostic ?? null
        record.error ||= cleanError(record.diagnostic && error?.message ? error.message : error)
        activityFailure(record, record.failure_phase, error, taskFailure(record).failure_reason, controller.signal.aborted)
        await this.save(directory, record)
      })
      .finally(() => this.active.delete(key))
    await published
    return record
  }
  async setBuildVariant(dataRoot, runId, taskId, buildVariant) {
    const normalized = normalizeBuildVariant(buildVariant)
    return this.exclusive(dataRoot, runId, taskId, async () => {
      const record = await this.read(dataRoot, runId, taskId)
      record.build_variant = normalized
      const persisted = { ...record }
      delete persisted.latest_build
      delete persisted.latest_pushed_build
      delete persisted.pushed_builds
      await this.save(await this.directory(dataRoot, runId, taskId), persisted)
      return { ...persisted, latest_build: record.latest_build, latest_pushed_build: record.latest_pushed_build, pushed_builds: record.pushed_builds }
    })
  }
  async prepareAndGenerate({ dataRoot, directory, record, cwd, signal, limits }) {
    for (const source of record.source_repositories) {
      const report = activityFor(record, 'preparing', source.repo_id)
      report('检查代码基线')
      await repositoryOperation(dataRoot, source.repo_id, async operationSignal => {
        const signal = operationSignal
        signal.throwIfAborted()
        const settings = await readRepositorySettings(dataRoot, source.repo_id)
        const sourcePath = await realpath(settings.git_path || path.join(dataRoot, 'repositories', source.repo_id))
        const personalBranch = settings.personal_branch
        const remoteBranch = settings.remote_branch || personalBranch
        if ((record.reused_from || record.reference_from) && sourcePath !== source.source?.path) {
          throw serviceError('仓库路径已变化，请重新核对打桩复用条件')
        }
        const dirty = Boolean(await this.git(sourcePath, ['status', '--porcelain'], signal))
        source.working_tree_dirty = dirty
        const ctx = await openSyncStore({ git: this.git, dataRoot, repoId: source.repo_id, sourcePath, settings, signal })
        const approved = (record.reused_from || record.reference_from)?.sync_revisions?.[source.repo_id]
        if (approved && approved !== ctx.revision) throw serviceError('同步基线已变化，请重新核对打桩复用条件')
        const sync = await this.prepareBaseline(dataRoot, ctx)
        const baseCommit = sync.base_commit
        if (sync.removed_commit) record.notices.push(source.repo_id + '：已在独立副本移除上次打桩修改 ' + sync.removed_commit.slice(0, 12))
        const checkout = path.join(directory, 'repositories', source.repo_id)
        report('检查代码基线', 'done')
        report('检出隔离副本')
        await cloneIsolatedCheckout(this.git, directory, ctx.store, checkout, signal)
        await this.git(checkout, ['remote', 'remove', 'origin'], signal)
        for (const setting of ['user.name', 'user.email']) {
          try { const value = await this.git(sourcePath, ['config', '--get', setting], signal); if (value) await this.git(checkout, ['config', setting, value], signal) }
          catch (error) { if (signal.aborted) throw error }
        }
        await this.git(checkout, ['checkout', '--detach', baseCommit], signal)
        source.comparison = await compareSnapshot(checkout, baseCommit, path.join(dataRoot, 'runs', record.run_id, 'inputs', 'source', source.repo_id))
        // Anything present now was produced by the host checkout, not by the generator.
        const baseline = await workspaceSnapshot(this.git, checkout, signal)
        const { paths: targetPaths, rangesByPath, symbols: hintSymbols } = collectTargetEvidenceSpecs(source.repo_id, record.cases, record.analysis_context)
        const harness = await inspectRepositoryHarness(checkout, source.repo_id, targetPaths, rangesByPath, hintSymbols)
        record.repositories.push({
          repo_id: source.repo_id,
          path: checkout,
          source_path: sourcePath,
          base_commit: baseCommit,
          base_branch: personalBranch,
          sync_branch: sync.sync_branch,
          source_commit: sync.source_commit,
          local_commit: sync.local_commit,
          personal_commit: sync.personal_commit,
          analysis_commit: source.analysis_commit ?? null,
          working_tree_dirty: dirty,
          branch: personalBranch,
          remote_branch: remoteBranch,
          workspace_baseline: baseline,
          baseline_unstaged: baseline.filter(entry => entry.status !== '??' && entry.status[1] !== ' ').map(entry => entry.path),
          ...(harness ? { harness } : {}),
        })
        report('检出隔离副本', 'done')
        await this.save(directory, record)
      }, { wait: true, signal })
    }
    signal.throwIfAborted()
    const scratchDirectory = path.join(directory, 'generation')
    addActivity(record, 'preparing', 'running', '准备打桩输入')
    await mkdir(scratchDirectory, { recursive: true })
    const inputPath = path.join(scratchDirectory, 'input.json'), outputPath = path.join(scratchDirectory, 'result.json')
    const analysisSource = path.join(dataRoot, 'runs', record.run_id, 'inputs', 'source')
    const fullInput = JSON.stringify({ ...record, analysis_source: analysisSource }, null, 2)
    const compactInput = JSON.stringify(compactGenerationInput(record, analysisSource), null, 1)
    await writeFile(inputPath, compactInput)
    record.input_stats = { full_bytes: Buffer.byteLength(fullInput), compact_bytes: Buffer.byteLength(compactInput) }
    addActivity(record, 'preparing', 'done', '准备打桩输入')
    record.status = 'generating'
    const report = activityFor(record, 'generating')
    const action = record.reused_from ? '复用已有补丁' : '生成补丁'
    report(action)
    await this.save(directory, record)
    let generated
    if (record.reused_from) {
      // Apply an earlier task's saved result to this fresh checkout; no model call.
      const bytes = await readFile(record.reused_from.file)
      if (hash(bytes) !== record.reused_from.sha256) throw serviceError('复用结果已改变，请重新核对')
      generated = JSON.parse(bytes.toString('utf8'))
      await writeFile(outputPath, bytes)
    } else {
      if (typeof this.generate !== 'function') throw serviceError('打桩执行器未接入')
      let referencePath = null
      if (record.reference_from) {
        referencePath = path.join(scratchDirectory, 'reference-result.json')
        const bytes = await readFile(record.reference_from.file)
        if (hash(bytes) !== record.reference_from.sha256) throw serviceError('参考结果已改变，请重新核对')
        await writeFile(referencePath, bytes)
      }
      const validateOutput = async candidate => {
        report('预检生成结果')
        const clone = structuredClone(candidate)
        normalizeInjectionResult(clone)
        checkInjectionResult(clone, record)
        for (const repo of record.repositories) {
          await this.cleanGeneratorCheckout(directory, record, repo, signal)
          const edits = clone.edits.filter(edit => edit.repo_id === repo.repo_id)
          if (!edits.length) continue
          const fileReport = activityFor(record, 'generating', repo.repo_id)
          for (const edit of edits) {
            fileReport('检查文件属性', 'running', edit.path)
            const attributes = await this.git(repo.path, ['check-attr', '-z', 'filter', '--', edit.path], signal)
            if (attributes.split('\0')[2] === 'lfs') throw serviceError(`本轮打桩不支持修改 LFS 文件：${edit.path}`)
            fileReport('检查文件属性', 'done', edit.path)
          }
          await applyInjectionEdits(repo.path, edits, { dryRun: true, report: fileReport, preview: true })
        }
        report('预检生成结果', 'done')
      }
      const result = await this.generate({ record, cwd, scratchDirectory, inputPath, outputPath, signal, budget: record.budget,
        prompt: injectionPrompt({ record, inputPath, outputPath, compactInput, referencePath, referenceError: record.reference_from?.error, limits }) + `\n用户补充说明：${record.instructions || '无'}`,
        validateOutput: async candidate => {
          try { await validateOutput(candidate) }
          catch (error) {
            activityFailure(record, 'generating', error, '生成结果未通过补丁验收', signal.aborted)
            throw error
          }
        },
        onActivity: event => {
          if (record.status !== 'generating' || record.result_saved || signal.aborted || !toolActions.has(event?.message)) return
          const repo = record.repositories.find(item => item.repo_id === event.repo_id)
          addActivity(record, 'generating', event.state, event.message, repo?.repo_id,
            event.path, { error: event.state === 'failed' ? '工具执行失败' : undefined })
        },
        onStarted: async session => {
          report('执行器已启动', 'info')
          record.agent_session = session
          await this.save(directory, record)
        },
        onTelemetry: async telemetry => {
          const last = record.telemetry
          if (telemetry?.length_continuations > (last?.length_continuations ?? 0)) report('续写生成结果', 'info')
          if (telemetry?.repair_turns > (last?.repair_turns ?? 0)) report('修正生成结果', 'info')
          if (telemetry?.budget_wrapup_triggered && !last?.budget_wrapup_triggered) report('整理生成结果', 'info')
          record.telemetry = telemetry
          await this.save(directory, record)
        } })
      signal.throwIfAborted()
      generated = result ?? JSON.parse(await readFile(outputPath, 'utf8'))
    }
    report(action, 'done')
    await this.applyAndStageResult({ directory, scratchDirectory, record, generated, signal, isRevalidate: false })
  }
  async cleanGeneratorCheckout(directory, record, repo, signal) {
    // The delivery is the result file. Changes the generator made to its source
    // copy are never mixed in: they are recorded, discarded, and the result is
    // applied to the clean checkout. A result that relied on them no longer
    // matches the original text and is rejected by exact-match apply.
    const changes = workspaceChanges(repo.workspace_baseline, await workspaceSnapshot(this.git, repo.path, signal))
    const head = await this.git(repo.path, ['rev-parse', 'HEAD'], signal)
    if (!changes.length && head === repo.base_commit) return
    const mergedChanges = [...(Array.isArray(repo.workspace_changes) ? repo.workspace_changes : []), ...changes]
    const seenChangeKeys = new Set()
    repo.workspace_changes = mergedChanges.filter(item => {
      const key = `${item.change}:${item.path}`
      if (seenChangeKeys.has(key)) return false
      seenChangeKeys.add(key)
      return true
    }).slice(0, 50)
    await this.git(repo.path, ['checkout', '-q', '--force', '--detach', repo.base_commit], signal)
    await this.git(repo.path, ['reset', '-q', '--hard', repo.base_commit], signal)
    await this.git(repo.path, ['clean', '-q', '-f', '-f', '-d'], signal)
    const remaining = workspaceChanges(repo.workspace_baseline, await workspaceSnapshot(this.git, repo.path, signal)).filter(item => item.change !== 'reverted')
    if (remaining.length || await this.git(repo.path, ['rev-parse', 'HEAD'], signal) !== repo.base_commit) {
      throw serviceError(`${repo.repo_id}：生成期间源码副本被改动且无法恢复（${describeChanges(remaining)}）。生成结果已保存，可“直接复用上次生成结果”在新的干净副本上应用`)
    }
    const notice = `${repo.repo_id}：执行器在生成期间改动了源码副本（${changes.length ? describeChanges(changes) : 'HEAD 被移动'}）。这些改动已丢弃，未混入提交；下面的差异只来自结果文件中登记的修改。`
    if (!record.notices.includes(notice)) record.notices.push(notice)
    await this.save(directory, record)
  }
  async applyAndStageResult({ directory, scratchDirectory, record, generated, signal, isRevalidate = false }) {
    const phase = isRevalidate ? 'validating' : 'generating'
    addActivity(record, phase, 'running', '保存生成结果')
    normalizeInjectionResult(generated)
    await mkdir(scratchDirectory, { recursive: true })
    // Keep the authored result available even if its transport shape is broken.
    await writeFile(path.join(scratchDirectory, 'authored-result.json'), JSON.stringify(generated, null, 2))
    const savedFile = await this.resolveSavedResultFile(directory)
    record.result_saved = true
    record.result_sha256 = savedFile ? hash(await readFile(savedFile)) : null
    addActivity(record, phase, 'done', '保存生成结果')
    addActivity(record, 'validating', 'running', '检查打桩结果')
    await this.save(directory, record)
    checkInjectionResult(generated, record)
    for (const notice of collectConsistencyNotices(generated, record)) {
      if (!record.notices.includes(notice)) record.notices.push(notice)
    }
    record.point_ownership = pointManifest(generated)
    if (!record.point_ownership.supported) record.notices.push(record.point_ownership.reason)
    record.result = { ...generated, points: structuredClone(generated.points) }
    annotateMarkers(record.result)
    delete record.result.edits
    addActivity(record, 'validating', 'done', '检查打桩结果')
    await this.save(directory, record)
    if (record.reused_from && !isRevalidate) {
      // Validate all repositories before staging the first one.
      for (const repo of record.repositories) {
        const edits = generated.edits.filter(edit => edit.repo_id === repo.repo_id)
        try { await applyInjectionEdits(repo.path, edits, { dryRun: true, report: activityFor(record, 'validating', repo.repo_id), preview: true }) }
        catch (error) { throw serviceError('复用的结果与当前源码不一致：' + error.message + '。请用“参考上次结果重新生成”') }
      }
      record.notices.push('已在隔离副本上试应用通过。请重新构建并核验，本次不继承历史实测结论。')
    }
    for (const repo of record.repositories) {
      signal?.throwIfAborted?.()
      const report = activityFor(record, 'validating', repo.repo_id)
      report('检查源码副本')
      if (isRevalidate) {
        try { if (!(await lstat(repo.path)).isDirectory()) throw new Error('missing') }
        catch { throw serviceError(`${repo.repo_id}：本任务的独立源码副本已不存在，请使用“直接复用已留存的生成结果”在新副本上应用`) }
        await this.git(repo.path, ['checkout', '-q', '--force', '--detach', repo.base_commit], signal)
        await this.git(repo.path, ['reset', '-q', '--hard', repo.base_commit], signal)
        await this.git(repo.path, ['clean', '-q', '-f', '-f', '-d'], signal)
        repo.diff = null; repo.diff_sha256 = null; repo.files = []
      } else {
        await this.cleanGeneratorCheckout(directory, record, repo, signal)
      }
      report('检查源码副本', 'done')
      const edits = generated.edits.filter(edit => edit.repo_id === repo.repo_id)
      if (!edits.length) continue
      for (const edit of edits) {
        report('检查文件属性', 'running', edit.path)
        const attributes = await this.git(repo.path, ['check-attr', '-z', 'filter', '--', edit.path], signal)
        if (attributes.split('\0')[2] === 'lfs') throw serviceError(`本轮打桩不支持修改 LFS 文件：${edit.path}`)
        report('检查文件属性', 'done', edit.path)
      }
      let files
      try { files = await applyInjectionEdits(repo.path, edits, { report, preview: true }) }
      catch (error) {
        if (record.reused_from && /未唯一匹配|新文件已存在/.test(error.message)) error.message = `复用的结果与当前源码不一致：${error.message}。请用“参考上次结果重新生成”，执行器只需重新定位变化的位置`
        throw error
      }
      report('检查补丁差异')
      await this.git(repo.path, ['add', '--', ...files], signal)
      repo.diff = await this.git(repo.path, ['diff', '--cached', '--no-ext-diff', '--no-textconv'], signal)
      report('检查补丁差异', 'done')
      if (!repo.diff) continue
      repo.diff_sha256 = hash(repo.diff)
      repo.files = files
      await this.save(directory, record)
    }
    if (!record.repositories.some(repo => repo.diff)) throw serviceError('本次没有形成代码差异')
    record.generation_complete = true
    delete record.failure_phase
    delete record.failure_reason
    addActivity(record, 'validating', 'done', '验收补丁')
    record.status = 'ready'; record.error = null; await this.save(directory, record)
  }
  async revalidate(dataRoot, runId, taskId) {
    return this.exclusive(dataRoot, runId, taskId, async () => {
      const record = await this.read(dataRoot, runId, taskId), directory = await this.directory(dataRoot, runId, taskId)
      if (activeStates.has(record.status)) throw serviceError('请先停止当前任务')
      if (record.status === 'pushed' || record.repositories?.some(repo => repo.commit)) throw serviceError('该任务已生成提交或推送，无需重新验收')
      if (!Array.isArray(record.repositories) || !record.repositories.length) throw serviceError('该任务尚未完成源码准备，请重新生成')
      const savedFile = await this.resolveSavedResultFile(directory)
      if (!savedFile) throw serviceError('该任务没有已保存的生成结果文件（result.json），请重新生成')
      let generated
      try { generated = JSON.parse(await readFile(savedFile, 'utf8')) }
      catch (error) { throw serviceError(`已保存的生成结果不是合法 JSON：${error.message}`) }
      addActivity(record, 'validating', 'info', '重新验收补丁')
      try {
        await this.applyAndStageResult({ directory, scratchDirectory: path.join(directory, 'generation'), record, generated, signal: new AbortController().signal, isRevalidate: true })
      } catch (error) {
        record.status = 'failed'
        record.failure_phase = 'validating'
        record.generation_complete = false
        record.error = cleanError(error)
        activityFailure(record, 'validating', error, taskFailure(record).failure_reason)
        await this.save(directory, record)
        throw error
      }
      // Drop projections from the previous read before returning this pass.
      return projectActivity(record, null, true)
    })
  }
  async exclusive(dataRoot, runId, taskId, callback) {
    const key = this.key(dataRoot, runId, taskId)
    if (this.queues.has(key) || this.active.has(key)) throw serviceError('本次打桩操作正在执行', 409)
    const work = Promise.resolve().then(callback); this.queues.set(key, work)
    try { return await work } finally { this.queues.delete(key) }
  }
  async buildExclusive(dataRoot, buildId, callback) {
    const key = this.buildKey(dataRoot, buildId)
    if (this.queues.has(key) || this.active.has(key)) throw serviceError('本次出包操作正在执行', 409)
    const work = Promise.resolve().then(callback); this.queues.set(key, work)
    try { return await work } finally { this.queues.delete(key) }
  }
  async branchExclusive(record, callback, signal, dataRoot) {
    const locksDir = path.join(await realpath(dataRoot), '.pangea', 'locks')
    await mkdir(locksDir, { recursive: true })
    const keys = []
    for (const repo of record.repositories) {
      const common = await this.git(repo.source_path, ['rev-parse', '--git-common-dir'])
      const commonReal = await realpath(path.resolve(repo.source_path, common))
      const branchLockName = repo.remote_branch || repo.personal_branch || repo.branch
      keys.push(path.join(locksDir, `branch-${hash(`${commonReal}\0${branchLockName}`).slice(0, 32)}.lock`))
    }
    const releases = []
    try {
      for (const key of [...new Set(keys)].sort()) {
        const previous = this.branchQueues.get(key) || Promise.resolve()
        let release; const gate = new Promise(resolve => { release = resolve })
        const tail = previous.then(() => gate)
        this.branchQueues.set(key, tail)
        releases.push(async () => { release(); if (this.branchQueues.get(key) === tail) this.branchQueues.delete(key) })
        signal?.throwIfAborted()
        let onAbort
        try {
          await Promise.race([previous, new Promise((_, reject) => {
            onAbort = () => reject(signal.reason || new Error('出包任务已停止'))
            signal?.addEventListener('abort', onAbort, { once: true })
          })])
        } finally { if (onAbort) signal?.removeEventListener('abort', onAbort) }
        signal?.throwIfAborted()
        let handle
        try { handle = await open(key, 'wx') }
        catch (error) {
          if (error.code !== 'EEXIST') throw error
          let owner = null
          try { owner = JSON.parse(await readFile(key, 'utf8')) } catch {}
          let dead = false
          if (Number.isInteger(owner?.pid) && owner.pid > 0) {
            try { process.kill(owner.pid, 0) } catch (reason) { dead = reason.code === 'ESRCH' }
          } else {
            try {
              const info = await lstat(key)
              if (Date.now() - info.mtimeMs > 10_000) dead = true
            } catch (statError) {
              if (statError.code === 'ENOENT') dead = true
            }
          }
          if (!dead) throw serviceError(`同一分支正在被另一出包操作使用，请稍后重试（锁文件：${key}）`, 409)
          await unlink(key).catch(unlinkError => { if (unlinkError.code !== 'ENOENT') throw unlinkError })
          handle = await open(key, 'wx')
        }
        releases.push(async () => { await handle.close(); await unlink(key).catch(() => {}) })
        await handle.writeFile(JSON.stringify({ pid: process.pid, build: record.id, created_at: Date.now() }))
      }
      const ids = [...new Set(record.repositories.map(repo => repo.repo_id))].sort()
      const guarded = (index, inheritedSignal) => index === ids.length ? callback(inheritedSignal) : repositoryOperation(dataRoot, ids[index], operationSignal => guarded(index + 1, operationSignal), { signal: inheritedSignal })
      return await guarded(0, signal)
    } finally { for (const release of releases.reverse()) await release() }
  }
  async syncContext(dataRoot, tasks = []) {
    const root = await realpath(dataRoot)
    const repoIds = new Set(tasks.flatMap(task => task.repo_ids || []).filter(isRepositoryId))
    for (const dirPath of [path.join(root, '.pangea', 'repository-settings'), path.join(root, 'repositories')]) {
      try {
        for (const entry of await readdir(dirPath, { withFileTypes: true })) {
          const name = entry.isFile() && entry.name.endsWith('.json') ? entry.name.slice(0, -5) : entry.isDirectory() ? entry.name : ''
          if (isRepositoryId(name)) repoIds.add(name)
        }
      } catch {}
    }
    const repositories = []
    for (const repoId of [...repoIds].sort()) {
      repositories.push(await this.inspectRepositoryStatus(dataRoot, repoId))
    }
    return repositories
  }

  async synchronizedPreview(dataRoot, repoId) {
    return this.withSyncStore(dataRoot, repoId, async ctx => {
      await this.prepareBaseline(dataRoot, ctx)
      return ctx
    })
  }

  async withSyncStore(dataRoot, repoId, callback) {
    if (!isRepositoryId(repoId)) throw serviceError('仓库标识无效')
    return repositoryOperation(dataRoot, repoId, async signal => {
      const settings = await readRepositorySettings(dataRoot, repoId)
      const sourcePath = await realpath(settings.git_path || path.join(dataRoot, 'repositories', repoId))
      const ctx = await openSyncStore({ git: this.git, dataRoot, repoId, sourcePath, settings, signal })
      return callback(ctx)
    }, { wait: true })
  }

  async syncRepository(dataRoot, repoId, { prepare = false } = {}) {
    return this.withSyncStore(dataRoot, repoId, async ctx => {
      if (!prepare) return ctx.sync
      try { return await this.prepareBaseline(dataRoot, ctx, { manual: true }) }
      catch (error) {
        if (!error.conflicts) throw error
        return { ...ctx.sync, status: 'conflict', conflicts: error.conflicts, error: error.message }
      }
    })
  }

  async prepareBaseline(dataRoot, ctx, options) {
    return prepareSync(ctx, () => this.collectRecordedInjectionCommits(dataRoot, ctx.sync.repo_id,
      { includeRestore: true, limit: Infinity }), options)
  }

  async buildContext(dataRoot) {
    const { tasks, builds } = await this.listWorkspace(dataRoot)
    const includableSet = new Set(tasks.filter(task => task.includable).map(task => `${task.run_id}\0${task.id}`))
    const pushedItemsByRepoSet = {}
    let defaultItems = []
    let defaultResolved = false
    for (const build of builds) {
      if (build.status !== 'pushed') continue
      const repoSetKey = [...new Set((build.repositories || []).map(repo => repo.repo_id).filter(Boolean))].sort().join(',')
      const validItems = (build.items || [])
        .filter(item => includableSet.has(`${item.run_id}\0${item.task_id}`))
        .map(item => ({ run_id: item.run_id, task_id: item.task_id }))
      if (!defaultResolved) {
        defaultItems = validItems
        defaultResolved = true
      }
      if (repoSetKey && !Object.hasOwn(pushedItemsByRepoSet, repoSetKey)) {
        pushedItemsByRepoSet[repoSetKey] = validItems
      }
    }
    const repositories = await this.syncContext(dataRoot, tasks)
    let buildPipeline = {}
    try { buildPipeline = JSON.parse(await readFile(path.join(await this.buildsRoot(dataRoot, { create: false }), 'pipeline.json'), 'utf8')) } catch {}
    const configuredRepoPipelines = repositories
      .filter(repo => repo.project_pipeline_configured && repo.pipeline_url)
      .map(repo => repo.pipeline_url)
    const uniqueRepoPipelines = [...new Set(configuredRepoPipelines)]
    const sharedRepoPipeline = repositories.length > 0
      && configuredRepoPipelines.length === repositories.length
      && uniqueRepoPipelines.length === 1
      ? uniqueRepoPipelines[0]
      : ''
    const latestPipeline = builds.find(b => b.pipeline_url)?.pipeline_url || ''
    const commit_config = await this.readCommitDefaults(dataRoot)
    return {
      tasks,
      builds,
      default_items: defaultItems,
      pushed_items_by_repo_set: pushedItemsByRepoSet,
      commit_config,
      pipeline_url: sharedRepoPipeline || (repositories.length <= 1 ? (buildPipeline.pipeline_url || latestPipeline || '') : ''),
      repositories,
    }
  }
  async loadAndValidateBuildTask(dataRoot, item, { resolvePoints = false } = {}) {
    if (!item || !id(item.run_id) || !id(item.task_id)) throw serviceError('所选打桩任务标识无效')
    const directory = await this.directory(dataRoot, item.run_id, item.task_id)
    try { JSON.parse(await readFile(path.join(directory, 'task.json'), 'utf8')) }
    catch (error) {
      if (error.code === 'ENOENT') throw serviceError(`打桩任务不存在：${item.task_id}`)
      throw serviceError(`打桩任务记录不可读（${item.task_id}）：${error.message}`)
    }
    const buildIndex = await this.taskBuildIndex(dataRoot)
    const record = await this.read(dataRoot, item.run_id, item.task_id, { buildIndex })
    if (activeStates.has(record.status)) throw serviceError(`打桩任务「${record.name || record.id}」仍在生成中，请等待完成后再出包`)
    if (!['ready', 'pushed'].includes(record.status) || record.generation_complete === false) {
      throw serviceError(`请先完整生成打桩任务「${record.name || record.id}」后再加入出包`)
    }
    const saved = await this.#savedResult(directory, record)
    const version = buildIndex.versions?.get(item.run_id + '\0' + item.task_id)
    const resolve = resolvePoints || version?.revised || item.active_point_ids !== undefined
    const history = resolve && historicalTask(record)
      ? await this.history.identify(directory, record, version, () => saved) : null
    const result = history?.result || saved.result
    const ownership = history?.reason ? { supported: false, reason: history.reason } : pointOwnership(result)
    return { record, result, ownership, edits: result.edits, resultSha256: saved.resultSha256, manifest: history?.manifest }
  }
  async #savedResult(directory, record) {
    const savedFile = await this.resolveSavedResultFile(directory)
    if (!savedFile || !inside(await realpath(directory), await realpath(savedFile))) throw serviceError(`打桩任务「${record.name || record.id}」缺少已保存的结果文件，请重新生成`)
    const bytes = await readFile(savedFile)
    const actualSha = hash(bytes)
    let parsed
    try { parsed = JSON.parse(bytes.toString('utf8')) }
    catch (error) { throw serviceError(`打桩任务「${record.name || record.id}」结果文件 JSON 损坏：${error.message}`) }
    normalizeInjectionResult(parsed)
    if (!Array.isArray(parsed?.edits) || !parsed.edits.length) {
      throw serviceError(`打桩任务「${record.name || record.id}」结果文件不包含代码修改`)
    }
    return { result: parsed, resultSha256: actualSha }
  }
  async loadBuildSelection(dataRoot, item, retry = false) {
    const task = await this.loadAndValidateBuildTask(dataRoot, item)
    const state = task.record.point_state
    if (retry && JSON.stringify(item.active_point_ids) !== JSON.stringify(state?.revised ? state.active_point_ids : undefined)) {
      throw serviceError('桩点选择已变化，请重新合成出包', 409)
    }
    if (!state?.revised) return task
    if (state.active_point_ids.length === 0) throw serviceError('该任务已全部撤回，请先在桩点变更中恢复', 409)
    if (!state.supported || task.record.result_sha256 !== task.resultSha256) throw serviceError('桩点归属或补丁已变化，请重新核对', 409)
    return selectPointEdits(task, state.active_point_ids)
  }
  // Rollback and ordinary publication must resolve identical overlaps (including CMake).
  async composeInjectionTree({ build, buildDir, repo, checkout, baseCommit, loadedTasks, opSignal }) {
    const report = activityFor(build, 'composing', repo.repo_id)
    let firstFailure
    const touchedBy = new Map()
    const baseSnapshots = new Map()
    const allFiles = new Set()
    const mergeTmpDir = path.join(buildDir, '.merge-tmp')
    const readRepoTextAt = async (commit, relPath, checkoutEol) => {
      if (commit === baseCommit && baseSnapshots.has(relPath)) return baseSnapshots.get(relPath)
      try {
        // Git can store LF even when the isolated checkout uses CRLF. Compare all three sides in checkout form.
        const raw = await this.git(checkout, ['cat-file', 'blob', `${commit}:${relPath}`], opSignal)
        return raw.replace(/\r?\n/g, checkoutEol)
      } catch (err) {
        if (opSignal.aborted) throw err
        return null
      }
    }
    for (const entry of loadedTasks) {
      const edits = entry.edits.filter(edit => edit.repo_id === repo.repo_id)
      if (!edits.length) continue
      try {
        for (const edit of edits) {
          report('检查文件属性', 'running', edit.path)
          const attributes = await this.git(checkout, ['check-attr', '-z', 'filter', '--', edit.path], opSignal)
          if (attributes.split('\0')[2] === 'lfs') throw serviceError(`不支持修改 LFS 文件：${edit.path}`)
          report('检查文件属性', 'done', edit.path)
        }
        const root = await realpath(checkout)
        for (const edit of edits) {
          const norm = posixPath(edit?.path || '')
          if (!norm || baseSnapshots.has(norm) || touchedBy.has(norm)) continue
          const targetFile = path.resolve(root, norm)
          if (inside(root, targetFile)) {
            report('读取合成基线', 'running', norm)
            const snap = await readFile(targetFile, 'utf8').catch(err => (err.code === 'ENOENT' ? null : undefined))
            if (snap !== undefined) {
              baseSnapshots.set(norm, snap)
              report('读取合成基线', 'done', norm)
            }
          }
        }
        const hasOverlap = edits.some(edit => touchedBy.has(posixPath(edit?.path || '')))
        let files
        if (!hasOverlap) {
          files = await applyInjectionEdits(checkout, edits, { report })
        } else {
          const taskBaseCommit = entry.record.repositories?.find(r => r.repo_id === repo.repo_id)?.base_commit || baseCommit
          const byFile = new Map()
          for (const edit of edits) {
            const norm = posixPath(edit?.path || '')
            if (!byFile.has(norm)) byFile.set(norm, [])
            byFile.get(norm).push(edit)
          }
          const mergedStage = new Map()
          for (const [norm, fileEdits] of byFile) {
            report('合并文件修改', 'running', norm)
            const oursContent = await readSafeRepoFile(root, norm)
            if (!touchedBy.has(norm)) {
              const direct = applyFileEditsToText(norm, oursContent, fileEdits)
              if (IS_CMAKE_FILE.test(norm)) checkCmakeSyntax(direct, norm)
              mergedStage.set(norm, direct)
            } else {
              const checkoutEol = oursContent?.includes('\r\n') ? '\r\n' : '\n'
              const baseContent = await readRepoTextAt(taskBaseCommit, norm, checkoutEol)
              const theirsContent = applyFileEditsToText(norm, baseContent, fileEdits)
              const merged = await mergeFileContent(this.git, checkout, mergeTmpDir, norm, { baseContent, oursContent, theirsContent }, opSignal)
              mergedStage.set(norm, merged)
            }
            report('合并文件修改', 'done', norm)
          }
          for (const [norm, content] of mergedStage) {
            report('写入补丁', 'running', norm)
            const targetFile = path.join(root, norm)
            await mkdir(path.dirname(targetFile), { recursive: true })
            await writeFile(targetFile, content, 'utf8')
            report('写入补丁', 'done', norm)
          }
          files = [...mergedStage.keys()]
        }
        repo.applied.push({ task_id: entry.record.id, run_id: entry.record.run_id, name: entry.record.name || entry.record.id, files })
        for (const file of files) {
          const norm = posixPath(file)
          allFiles.add(norm)
          if (!touchedBy.has(norm)) touchedBy.set(norm, [])
          touchedBy.get(norm).push(entry.record)
        }
      } catch (applyErr) {
        opSignal.throwIfAborted()
        activityFailure(build, 'composing', applyErr, '无法合并文件修改')
        const failure = build.activity.at(-1)
        firstFailure ??= failure
        const overlaps = [...new Set(edits.flatMap(edit => {
          const norm = posixPath(edit?.path || '')
          return (touchedBy.get(norm) || []).map(other => `「${other.name || other.id}」（${norm}）`)
        }))]
        const overlapHint = overlaps.length ? `；与已应用的打桩任务修改同一文件冲突：${overlaps.join('、')}` : ''
        repo.failures.push({
          ...(failure.conflict_line && { conflict_line: failure.conflict_line }),
          task_id: entry.record.id,
          run_id: entry.record.run_id,
          name: entry.record.name || entry.record.id,
          error: `${cleanError(applyErr)}${overlapHint}`,
        })
      }
    }
    await rm(mergeTmpDir, { recursive: true, force: true }).catch(() => {})
    if (!repo.failures.length) {
      report('核对合成结果')
      if (allFiles.size) await this.git(checkout, [...(build.rollback ? ['--literal-pathspecs'] : []), 'add', '--', ...allFiles], opSignal)
      repo.tree = (await this.git(checkout, ['write-tree'], opSignal)).trim()
      report('核对合成结果', 'done')
    }
    return firstFailure
  }
  async rollback(dataRoot, input = {}) {
    if (!id(input?.run_id) || !id(input?.task_id)) throw serviceError('所选打桩任务标识无效')
    return rollbackInjection(this, dataRoot, input, {
      cloneIsolatedCheckout, addActivity, activityFailure, isRemotePushRejected,
    })
  }
  async build(dataRoot, input = {}) {
    const background = input.background === true
    const retryBuildId = input.build_id ? String(input.build_id) : ''
    const runBuild = async () => {
      let build, buildDir, loadedTasks, restoreBaseline
      if (retryBuildId) {
        build = await this.readBuild(dataRoot, retryBuildId)
        if (build.rollback) throw serviceError('撤回任务不可按普通出包重试，请重新预览撤回范围', 409)
        if (build.status === 'pushed') return build
        if (activeBuildStates.has(build.status)) throw serviceError('本次出包正在执行', 409)
        buildDir = await this.buildDirectory(dataRoot, retryBuildId)
        restoreBaseline = build.restore_baseline === true
        loadedTasks = []
        for (const item of build.items || []) {
          loadedTasks.push(await this.loadBuildSelection(dataRoot, item, true))
        }
      } else if (input.restore_baseline === true) {
        if (Array.isArray(input.items) && input.items.length) throw serviceError('恢复干净基线模式不能同时包含打桩任务')
        restoreBaseline = true
        loadedTasks = []
      } else {
        restoreBaseline = false
        const rawItems = input.items
        if (!Array.isArray(rawItems) || !rawItems.length) throw serviceError('请至少勾选一个就绪的打桩任务加入出包')
        const itemKeys = rawItems.map(item => `${item?.run_id || ''}\0${item?.task_id || ''}`)
        if (new Set(itemKeys).size !== itemKeys.length) throw serviceError('出包任务列表中包含重复项')
        const unsorted = []
        for (const item of rawItems) {
          unsorted.push(await this.loadBuildSelection(dataRoot, item))
        }
        loadedTasks = unsorted.sort((a, b) =>
          String(a.record.created_at || '').localeCompare(String(b.record.created_at || ''))
          || String(a.record.id).localeCompare(String(b.record.id)))
      }
      let targetRepoIds
      if (retryBuildId) {
        targetRepoIds = [...new Set((build.repositories || []).map(repo => repo.repo_id))]
      } else if (restoreBaseline) {
        const rawRepoIds = input.repo_ids
        if (!Array.isArray(rawRepoIds) || !rawRepoIds.length) throw serviceError('请选择需要恢复干净基线的目标仓库')
        if (new Set(rawRepoIds).size !== rawRepoIds.length) throw serviceError('恢复干净基线的目标仓库列表中包含重复项')
        targetRepoIds = rawRepoIds.map(repoId => String(repoId))
      } else {
        targetRepoIds = [...new Set(loadedTasks.flatMap(entry => entry.edits.map(edit => edit?.repo_id).filter(Boolean)))]
      }
      if (!targetRepoIds.length) throw serviceError(restoreBaseline ? '请选择需要恢复干净基线的目标仓库' : '所选打桩任务没有目标仓库修改')
      const repoConfigs = new Map()
      for (const repoId of targetRepoIds) {
        if (!isRepositoryId(repoId)) throw serviceError(`仓库标识无效：${repoId}`)
        const settings = await readRepositorySettings(dataRoot, repoId)
        if (!settings.personal_branch) throw serviceError(`${repoId}：请先在仓库配置中选择个人开发分支`)
        const personalBranch = settings.personal_branch
        const remoteBranch = settings.remote_branch || personalBranch
        const forbidden = protectedBranchReason(personalBranch) || protectedBranchReason(remoteBranch)
        if (forbidden) throw serviceError(`${repoId}：${forbidden}。请在仓库配置改选个人开发分支`)
        const remote = String(settings.remote || 'origin')
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote)) throw serviceError(`${repoId}：远端名称无效`)
        const rawSourcePath = settings.git_path || path.join(dataRoot, 'repositories', repoId)
        let source
        try { source = await inspectSource(rawSourcePath) } catch (error) { throw serviceError(`${repoId}：${error.message}`) }
        if (source.kind !== 'git') throw serviceError(source.error || `${repoId} 尚未关联 Git 仓库`)
        repoConfigs.set(repoId, {
          repo_id: repoId,
          source_path: source.path,
          personal_branch: personalBranch,
          remote_branch: remoteBranch,
          remote,
          pipeline_url: Object.hasOwn(settings, 'pipeline_url') ? (settings.pipeline_url || '') : null,
        })
      }
      const buildId = retryBuildId || randomUUID()
      const commitSubject = {
        id: buildId,
        restore_baseline: restoreBaseline,
        items: loadedTasks.map(entry => ({
          run_id: entry.record.run_id,
          task_id: entry.record.id,
          name: entry.record.name || entry.record.cases?.[0]?.title || entry.record.id,
        })),
      }
      const precheckTimeoutMs = input.precheck_timeout_ms ?? DEFAULT_REGEX_TIMEOUT_MS
      const savedDefaults = await this.readCommitDefaults(dataRoot)
      const detectedHookRegex = extractRemoteHookRegex(build?.error)
        || (/【问题单号|Commit message does not follow|pre-receive hook declined/i.test(build?.error || '') ? DEFAULT_INTRANET_COMMIT_REGEX : '')
      let desiredMessage
      let nextCommitConfig = build?.commit_config || null
      if (input.commit_config && typeof input.commit_config === 'object') {
        const normalizedConfig = normalizeCommitConfig(input.commit_config, build?.commit_config || savedDefaults)
        if (detectedHookRegex && !normalizedConfig.pattern) normalizedConfig.pattern = detectedHookRegex
        const checked = resolveCommitMessage(normalizedConfig, commitSubject, { timeoutMs: precheckTimeoutMs })
        if (!checked.ok) throw serviceError(checked.error)
        desiredMessage = checked.message
        await this.saveCommitDefaults(dataRoot, normalizedConfig)
        nextCommitConfig = normalizedConfig
      } else if (input.commit_message !== undefined && input.commit_message !== null) {
        const baseConfig = normalizeCommitConfig(build?.commit_config, savedDefaults)
        const activePattern = detectedHookRegex || (baseConfig.mode === 'default' ? baseConfig.pattern : (baseConfig.pattern || DEFAULT_INTRANET_COMMIT_REGEX))
        const checked = validateRawCommitMessage(String(input.commit_message), activePattern, { timeoutMs: precheckTimeoutMs })
        if (!checked.ok) throw serviceError(checked.error)
        desiredMessage = checked.message
      } else {
        const effectiveConfig = normalizeCommitConfig(build?.commit_config, savedDefaults)
        if (detectedHookRegex && !effectiveConfig.pattern) effectiveConfig.pattern = detectedHookRegex
        if (effectiveConfig.mode === 'default' && !effectiveConfig.custom_message && build?.commit_message && !/^(?:test: fault injection|revert: restore clean baseline)\b/.test(build.commit_message)) {
          effectiveConfig.custom_message = build.commit_message
        }
        const checked = resolveCommitMessage(effectiveConfig, commitSubject, { timeoutMs: precheckTimeoutMs })
        if (!checked.ok) throw serviceError(checked.error)
        desiredMessage = checked.message
        nextCommitConfig = effectiveConfig
      }
      const selectedRepoPipelines = targetRepoIds
        .map(repoId => ({ repo_id: repoId, pipeline_url: repoConfigs.get(repoId)?.pipeline_url || '' }))
        .filter(entry => Boolean(entry.pipeline_url))
      const fallbackSelectedPipeline = selectedRepoPipelines[0]?.pipeline_url || ''
      const configuredPipeline = input.pipeline_url !== undefined
        ? validateHttpPipelineUrl(input.pipeline_url)
        : (build?.pipeline_url ?? fallbackSelectedPipeline)
      if (input.pipeline_url !== undefined) {
        const buildsBase = await this.buildsRoot(dataRoot, { create: true })
        await writeTaskStoreFile(path.join(buildsBase, 'pipeline.json'), JSON.stringify({ pipeline_url: configuredPipeline }) + '\n')
      }
      buildDir = buildDir || await this.buildDirectory(dataRoot, buildId)
      if (!build) {
        build = {
          id: buildId,
          created_at: new Date().toISOString(),
          status: 'composing',
          ...(restoreBaseline ? { restore_baseline: true } : {}),
          items: loadedTasks.map(entry => ({
            run_id: entry.record.run_id,
            task_id: entry.record.id,
            name: entry.record.name || entry.record.cases?.[0]?.title || entry.record.id,
            created_at: entry.record.created_at,
            result_sha256: entry.resultSha256,
            ...(entry.ownership.supported && { point_manifest: entry.manifest || pointManifest(entry.result) }),
            ...(entry.activeIds && { active_point_ids: entry.activeIds, point_revision: true }),
          })),
          repositories: targetRepoIds.map(repoId => {
            const cfg = repoConfigs.get(repoId)
            return {
              repo_id: repoId,
              source_path: cfg.source_path,
              base_commit: null,
              base_branch: '',
              personal_branch: cfg.personal_branch,
              remote: cfg.remote,
              remote_branch: cfg.remote_branch,
              remote_head: null,
              tree: null,
              commit: null,
              committed_message: null,
              pushed: false,
              push_result: null,
              applied: [],
              failures: [],
              ...(cfg.pipeline_url ? { pipeline_url: cfg.pipeline_url } : {}),
            }
          }),
          commit_message: desiredMessage,
          ...(nextCommitConfig ? { commit_config: nextCommitConfig } : {}),
          pipeline_url: configuredPipeline,
          repository_pipelines: selectedRepoPipelines,
          notices: [],
          error: null,
        }
      } else {
        build.commit_message = desiredMessage
        if (nextCommitConfig) build.commit_config = nextCommitConfig
        build.pipeline_url = configuredPipeline
        build.repository_pipelines = selectedRepoPipelines
        build.error = null
        delete build.error_code
        delete build.failure_phase
        delete build.failure_kind
        delete build.failure_repository
        delete build.conflict_line
        delete build.current_repository
        build.status = 'composing'
      }
      const controller = new AbortController()
      const bKey = this.buildKey(dataRoot, buildId)
      // Retries reuse the build ID, but their observations are independent.
      build.activity = []
      addActivity(build, 'composing', 'running', '合成补丁')
      const operation = { controller, done: null, status: 'composing', activity: build.activity }
      this.active.set(bKey, operation)
      const published = this.saveBuild(buildDir, build)
      operation.done = published.then(async () => {
        try {
          const signal = controller.signal
          const inputs = hash(JSON.stringify(loadedTasks.map(task => task.activeIds ? [task.resultSha256, task.activeIds] : task.resultSha256)))
          // Phase A: compose clean detached baseline + apply selected tasks' edits per repository
          let firstFailure
          for (const repo of build.repositories) {
            signal.throwIfAborted()
            const checkout = path.join(buildDir, 'repositories', repo.repo_id)
            repo.checkout = checkout
            if (repo.pushed) continue
            const report = activityFor(build, 'composing', repo.repo_id)
            report('检查代码基线')
            await repositoryOperation(dataRoot, repo.repo_id, async opSignal => {
              opSignal.throwIfAborted()
              const cfg = repoConfigs.get(repo.repo_id)
              const sourcePath = await realpath(cfg.source_path)
              const settings = await readRepositorySettings(dataRoot, repo.repo_id)
              if (repo.personal_branch !== settings.personal_branch || repo.remote_branch !== (settings.remote_branch || settings.personal_branch)) {
                throw serviceError(repo.repo_id + '：个人分支配置已变更，请重新发起出包')
              }
              const ctx = await openSyncStore({ git: this.git, dataRoot, repoId: repo.repo_id, sourcePath, settings, signal: opSignal })
              const remoteUrl = ctx.targetUrl
              // A transport error may have occurred after the server accepted
              // the commit. Confirm that delivery before trying to strip old
              // injections or reapply the same task on a newer commit.
              if (repo.commit && repo.push_result === 'unconfirmed') {
                report('核对个人分支')
                let delivered = repo.commit === ctx.sync.personal_commit
                if (!delivered) {
                  try { delivered = await ctx.run('merge-base', repo.commit, ctx.sync.personal_commit) === repo.commit }
                  catch { opSignal.throwIfAborted() }
                }
                if (delivered) {
                  await verifyDelivery(ctx, repo, inputs, restoreBaseline)
                  repo.remote_head = ctx.sync.personal_commit
                  repo.pushed = true
                  repo.push_result = 'confirmed'
                  report('远端已包含本次提交', 'done')
                  await this.saveBuild(buildDir, build)
                  return
                }
                report('检查代码基线')
              }
              const sync = await this.prepareBaseline(dataRoot, ctx)
              const baseCommit = sync.base_commit
              report('检查代码基线', 'done')
              if (repo.tree && repo.sync_revision === ctx.revision && repo.base_commit === baseCommit && repo.inputs_hash === inputs) {
                try {
                  await this.git(checkout, ['cat-file', '-e', repo.tree + '^{tree}'], opSignal)
                  if (repo.commit) await this.git(checkout, ['cat-file', '-e', repo.commit + '^{commit}'], opSignal)
                  repo.remote_url = remoteUrl
                  report('复用已合成的修改', 'done')
                  return
                } catch { opSignal.throwIfAborted() }
              }
              Object.assign(repo, {
                source_path: sourcePath, remote_url: remoteUrl, remote: sync.remote,
                base_commit: baseCommit, base_branch: sync.personal_branch, sync_branch: sync.sync_branch,
                personal_commit: sync.personal_commit, source_commit: sync.source_commit, local_commit: sync.local_commit,
                sync_revision: ctx.revision, sync_identity: ctx.identity, inputs_hash: inputs, removed_commit: sync.removed_commit,
                applied: [], failures: [], tree: null, commit: null, committed_message: null, remote_head: null, push_result: null,
              })
              report('检出隔离副本')
              await cloneIsolatedCheckout(this.git, buildDir, ctx.store, checkout, opSignal)
              for (const setting of ['user.name', 'user.email']) {
                try { const value = await this.git(sourcePath, ['config', '--get', setting], opSignal); if (value) await this.git(checkout, ['config', setting, value], opSignal) }
                catch { if (opSignal.aborted) throw opSignal.reason }
              }
              await this.git(checkout, ['remote', 'set-url', 'origin', remoteUrl], opSignal)
              await this.git(checkout, ['checkout', '--detach', baseCommit], opSignal)
              report('检出隔离副本', 'done')
              const failure = await this.composeInjectionTree({ build, buildDir, repo, checkout, baseCommit, loadedTasks, opSignal })
              firstFailure ??= failure
              await this.saveBuild(buildDir, build)
            }, { wait: true, signal })
          }
          const failedRepos = build.repositories.filter(repo => repo.failures?.length)
          if (failedRepos.length) {
            build.failure_phase = 'composing'
            build.failure_kind = 'patch_mismatch'
            build.failure_repository = failedRepos[0].repo_id
            if (firstFailure?.conflict_line) build.conflict_line = firstFailure.conflict_line
            build.status = 'failed'
            if (build.activity.at(-1) !== firstFailure) {
              addActivity(build, 'composing', 'failed', '合成补丁', build.failure_repository,
                firstFailure?.path, { error: firstFailure?.error || '有补丁未能合入本次出包', conflict_line: firstFailure?.conflict_line })
            }
            const details = failedRepos.flatMap(repo => repo.failures.map(item => `${repo.repo_id} · 任务「${item.name}」：${item.error}`))
            build.error = `共有 ${details.length} 项补丁失配，本次未生成提交且未推送：\n${details.join('\n')}`
            await this.saveBuild(buildDir, build)
            await rm(path.join(buildDir, 'repositories'), { recursive: true, force: true })
            return build
          }
          // Phase B: recheck all synchronized inputs under the branch locks before publishing.
          addActivity(build, 'composing', 'done', '合成补丁')
          operation.status = 'pushing'
          build.status = 'pushing'
          addActivity(build, 'pushing', 'running', '准备推送')
          delete build.remote_diverged_repo
          delete build.remote_diverged_head
          delete build.remote_diverged_commits
          await this.saveBuild(buildDir, build)
          await this.branchExclusive(build, async lockSignal => {
            // A queued build may have loaded its edits before a point operation
            // took the same lock. Re-read membership before *any* publication.
            // Historical tasks gain a verified manifest on first selection,
            // possibly after this build already loaded the original edits.
            if (loadedTasks.some(t => t.result.points?.length)) {
              const { versions } = await this.taskBuildIndex(dataRoot)
              for (const task of loadedTasks) {
                if (!task.result.points?.length) continue
                const version = versions.get(task.record.run_id + '\0' + task.record.id)
                if (JSON.stringify(version?.active_point_ids) !== JSON.stringify(task.activeIds))
                  throw serviceError('合成期间桩点选择已变化，请按最新桩点重新出包', 409)
              }
            }
            const msgFile = path.join(buildDir, 'commit-message.txt')
            await writeFile(msgFile, desiredMessage, 'utf8')
            // Pass 1: verify settings, fetch remote head, reconcile or synthesize commit-tree for every unfinished repository
            for (const repo of build.repositories) {
              lockSignal.throwIfAborted()
              const report = activityFor(build, 'pushing', repo.repo_id)
              report('核对个人分支')
              const configured = await readRepositorySettings(dataRoot, repo.repo_id)
              const configuredPath = await realpath(configured.git_path || path.join(dataRoot, 'repositories', repo.repo_id))
              if (configuredPath !== repo.source_path) throw serviceError(`${repo.repo_id}：仓库目录已变更，请重新发起出包`)
              const personalBranch = configured.personal_branch || ''
              const remoteBranch = configured.remote_branch || personalBranch
              if (personalBranch !== repo.personal_branch || remoteBranch !== repo.remote_branch) {
                throw serviceError(`${repo.repo_id}：个人分支配置已变更，请重新发起出包`)
              }
              const forbidden = protectedBranchReason(personalBranch) || protectedBranchReason(remoteBranch)
              if (forbidden) throw serviceError(`${repo.repo_id}：${forbidden}；本次不会提交或推送`)
              const fresh = await openSyncStore({
                git: this.git, dataRoot, repoId: repo.repo_id, sourcePath: configuredPath, settings: configured, signal: lockSignal,
              })
              if (repo.pushed) {
                await verifyDelivery(fresh, repo, inputs, restoreBaseline)
                report('核对个人分支', 'done')
                continue
              }
              if (fresh.revision !== repo.sync_revision) {
                throw serviceError(repo.repo_id + '：合成期间个人分支或同步来源已更新，已暂停推送。重试本次出包将重新同步并合成提交。', 409)
              }
              // A cached retry checkout must not redirect a push to an old URL.
              const urls = await this.git(repo.checkout, ['remote', 'get-url', '--push', '--all', 'origin'], lockSignal)
              if (urls !== fresh.targetUrl) {
                await this.git(repo.checkout, ['remote', 'set-url', 'origin', fresh.targetUrl], lockSignal)
                try { await this.git(repo.checkout, ['config', '--local', '--unset-all', 'remote.origin.pushurl'], lockSignal) }
                catch { lockSignal.throwIfAborted() }
                if (await this.git(repo.checkout, ['remote', 'get-url', '--push', '--all', 'origin'], lockSignal) !== fresh.targetUrl) {
                  throw serviceError(repo.repo_id + '：个人分支推送地址不一致，请重新发起出包')
                }
              }
              const remoteHead = fresh.sync.personal_commit
              const parents = await publicationParents(this.git, repo.checkout, repo, lockSignal)
              const remoteTree = (await this.git(repo.checkout, ['rev-parse', `${remoteHead}^{tree}`], lockSignal)).trim()
              if (remoteTree === repo.tree && parents.length === 2) {
                repo.remote_head = remoteHead
                repo.commit = remoteHead
                repo.pushed = true
                repo.push_result = 'unchanged'
                report('远端内容一致，无需推送', 'done')
                await this.saveBuild(buildDir, build)
                continue
              }
              report('核对个人分支', 'done')
              if (!repo.commit || repo.remote_head !== remoteHead || repo.committed_message !== desiredMessage) {
                report('生成提交')
                const author = ['-c', 'commit.gpgsign=false']
                for (const [name, fallback] of [['user.name', 'PANGEA'], ['user.email', 'pangea@localhost']]) {
                  try { await this.git(repo.checkout, ['config', '--get', name], lockSignal) }
                  catch { lockSignal.throwIfAborted(); author.push('-c', `${name}=${fallback}`) }
                }
                const commit = (await this.git(repo.checkout, [...author, 'commit-tree', repo.tree, ...parents, '-F', msgFile], lockSignal)).trim()
                repo.remote_head = remoteHead
                repo.commit = commit
                repo.committed_message = desiredMessage
                report('生成提交', 'done')
                await this.saveBuild(buildDir, build)
              }
            }
            // Pass 2: plain fast-forward push to remote personal branch (never writes local source_path)
            for (const repo of build.repositories) {
              lockSignal.throwIfAborted()
              if (repo.pushed) continue
              build.current_repository = repo.repo_id
              repo.push_result = 'unconfirmed'
              addActivity(build, 'pushing', 'running', '推送个人分支', repo.repo_id)
              await this.saveBuild(buildDir, build)
              try {
                await this.git(repo.checkout, ['push', 'origin', `${repo.commit}:refs/heads/${repo.remote_branch}`], lockSignal)
              } catch (pushError) {
                if (isRemotePushRejected(pushError) || /non-fast-forward|fetch first/i.test(String(pushError?.stderr || pushError?.message || ''))) {
                  repo.push_result = 'rejected'
                  await this.saveBuild(buildDir, build)
                }
                throw pushError
              }
              repo.pushed = true
              repo.push_result = 'confirmed'
              addActivity(build, 'pushing', 'done', '推送个人分支', repo.repo_id)
              await this.saveBuild(buildDir, build)
            }
          }, controller.signal, dataRoot)
          delete build.current_repository
          build.status = 'pushed'
          build.error = null
          addActivity(build, 'pushing', 'done', '个人分支已确认')
          await this.saveBuild(buildDir, build)
          await rm(path.join(buildDir, 'repositories'), { recursive: true, force: true })
          await rm(path.join(buildDir, 'commit-message.txt'), { force: true })
          return build
        } catch (error) {
          if (activeBuildStates.has(build.status)) build.failure_phase = build.status
          if (build.current_repository && build.repositories.some(repo =>
            repo.repo_id === build.current_repository && !repo.pushed)) build.failure_repository = build.current_repository
          if (build.current_repository && build.repositories.some(repo =>
            repo.repo_id === build.current_repository && repo.push_result === 'rejected')) build.failure_kind = 'rejected'
          delete build.current_repository
          build.status = controller.signal.aborted ? 'cancelled' : 'failed'
          activityFailure(build, build.failure_phase || operation.status, error, buildProgress(build).failure_reason, controller.signal.aborted)
          const rawErr = cleanError(error)
          const unconfirmed = build.repositories.some(repo => !repo.pushed && repo.push_result === 'unconfirmed')
          const nonFastForward = build.repositories.some(repo => !repo.pushed && repo.push_result === 'rejected') && /non-fast-forward|fetch first/i.test(rawErr)
          build.error = (unconfirmed ? '推送结果待确认；重试本次出包时将先本地校验提交信息合规，再查询远端决定确认或重推。\n' : '')
            + (controller.signal.aborted ? '出包操作已停止，可重试本次出包' : rawErr)
            + (nonFastForward ? '\n远端个人分支已被推进；重试本次出包将以新的远端分支头重新合成提交。' : '')
          await this.saveBuild(buildDir, build)
          return build
        }
      }).finally(() => this.active.delete(bKey))
      if (background) operation.done.catch(() => {})
      await published
      if (background) {
        const { repositories, ...rest } = build
        return structuredClone({ ...rest, repositories: repositories.map(({ checkout, remote_url, ...repo }) => repo) })
      }
      const completed = await operation.done
      const { repositories, ...rest } = completed
      return { ...rest, repositories: repositories.map(({ checkout, remote_url, ...repo }) => repo) }
    }
    return retryBuildId ? this.buildExclusive(dataRoot, retryBuildId, runBuild) : runBuild()
  }
  async cancelBuild(dataRoot, buildId) {
    const operation = this.active.get(this.buildKey(dataRoot, buildId))
    if (operation) { operation.controller.abort(new Error('用户停止出包任务')); await operation.done }
    return this.readBuild(dataRoot, buildId)
  }
  // mode: 'regenerate' (fresh generation), 'reference' (generation starting from
  // this task's saved result) or 'reuse' (apply the saved result; no model call).
  async retry(dataRoot, runId, taskId, cwd, { mode = 'regenerate', run, revision, budget } = {}) {
    if (run && run.run_id !== runId) throw serviceError('打桩任务与当前分析不一致', 409)
    const previous = await this.read(dataRoot, runId, taskId)
    if (activeStates.has(previous.status)) throw serviceError('请先停止当前任务')
    if (!['regenerate', 'reference', 'reuse'].includes(mode)) throw serviceError('未知重试方式')
    if (mode !== 'regenerate' && !previous.result_saved) throw serviceError('该任务没有已保存的生成结果，请重新生成')
    return this.start({ dataRoot, cwd,
      run: run ?? { run_id: runId, analysis_context: previous.analysis_context ?? null, source_snapshot: { repositories: previous.source_repositories.map(repo => ({ repo_id: repo.repo_id })) }, details: { test_cases: previous.cases } },
      input: { case_keys: previous.case_keys, reuse_revision: revision, repositories: previous.source_repositories.map(repo => ({ repo_id: repo.repo_id })),
        budget: { ...previous.budget, ...injectionBudgetOverrides(budget) },
        baseline_acknowledged: previous.baseline_acknowledged, provider_id: previous.provider_id, agent_model: previous.agent_model, instructions: previous.instructions,
        delivery_mode: previous.delivery_mode, build_variant: previous.build_variant,
        pipeline_url: previous.pipeline_url, name: previous.name,
        ...(mode === 'reuse' ? { reuse_task_id: taskId } : mode === 'reference' ? { reference_task_id: taskId, reference_error: previous.error || '' } : {}) } }, { requireReceipt: false })
  }
  async registerPipelinePackage(dataRoot, build, item, job, artifact, used) {
    const { run_id, task_id } = item
    return this.exclusive(dataRoot, run_id, task_id, async () => {
      const index = await this.taskBuildIndex(dataRoot)
      const task = await this.read(dataRoot, run_id, task_id, { buildIndex: index })
      if (!currentDelivery(task, build.id, item)) return false
      const previous = task.build_metadata?.[build.id] || (task.build?.build_id === build.id ? task.build : null)
      if (previous?.auto_request_id === job.request_id)
        return previous.auto_job_id === job.job_id && previous.package_id === artifact.package_id &&
          previous.package_sha256 === artifact.package_sha256
      // Verification history and live sync use build_id. Replacing a registered
      // package under that ID would reattribute earlier or pending verdicts.
      if (used || previous?.package_id || previous?.package_sha256 ||
          task.verification?.some(row => row.build?.build_id === build.id)) return false
      const receipt = {
        build_id: build.id, auto_job_id: job.job_id, auto_request_id: job.request_id,
        package_id: artifact.package_id, package_sha256: artifact.package_sha256,
        checkout_status: job.checkout_status, variant: job.variant || 'platform',
        url: previous?.url || build.pipeline_url || '', notes: previous?.notes || '',
        commits: build.repositories.map(repo => ({ repo_id: repo.repo_id, commit: repo.confirmed_tip || repo.commit })),
      }
      // Persist only the stored task, never the computed point state or activity.
      const directory = await this.directory(dataRoot, run_id, task_id)
      const record = JSON.parse(await readFile(path.join(directory, 'task.json'), 'utf8'))
      if (record.id !== task_id || record.run_id !== run_id) throw serviceError('打桩任务身份不匹配')
      record.build_metadata = { ...record.build_metadata, [build.id]: receipt }
      record.build = receipt
      await this.save(directory, record)
      return true
    })
  }
  async recordVerification(dataRoot, runId, taskId, input, {
    sourceVerifyId, reviewedTrace, reviewedBinding, previouslySynced = false, retryConfirmedAt, syncOnly = false, verifiedPackage,
  } = {}) {
    return this.exclusive(dataRoot, runId, taskId, async () => {
      const requestedBuildId = String(input?.build_id || input?.build?.build_id || '').trim() || null
      // Live sync names a specific package and consumes no task listing.
      // Revalidate that package inside each write lock, even on retry.
      const bound = syncOnly && sourceVerifyId && requestedBuildId
      const buildIndex = bound ? await this.taskBuildIndex(dataRoot, { onlyBuildId: requestedBuildId }) : null
      const record = await this.read(dataRoot, runId, taskId, { buildIndex })
      const pushedBuilds = Array.isArray(record.pushed_builds) ? record.pushed_builds : (record.latest_pushed_build ? [record.latest_pushed_build] : [])
      const legacyCommits = (record.repositories || []).filter(repo => repo.commit).map(repo => ({ repo_id: repo.repo_id, commit: repo.commit }))
      let selectedBuild = null
      if (requestedBuildId) {
        selectedBuild = pushedBuilds.find(b => b.build_id === requestedBuildId) || null
        if (!selectedBuild) {
          throw serviceError(`指定的构建 ${requestedBuildId} 不存在或未包含本打桩任务的已推送记录`)
        }
      } else if (!sourceVerifyId && record.build_unavailable) {
        throw serviceError('当前构建记录不完整，请明确选择已推送的历史构建。', 409)
      } else if (!sourceVerifyId && pushedBuilds.length > 0) {
        selectedBuild = pushedBuilds[0]
      }
      const commits = selectedBuild?.commits?.length ? selectedBuild.commits : legacyCommits
      const buildId = selectedBuild?.build_id || null
      if (!sourceVerifyId && record.point_state?.revised && (buildId !== record.point_state.build_id ||
        !record.point_state.active_point_ids.length)) {
        throw serviceError('该构建已失效，请重新选择当前有效桩点对应的构建', 409)
      }
      const sameBuild = Boolean(buildId ? record.build?.build_id === buildId : !record.build?.build_id)
      const recordedForBuild = buildId
        ? (record.build_metadata?.[buildId]
          || [...(record.verification || [])].reverse().find(entry => entry?.build?.build_id === buildId)?.build
          || null)
        : null
      const prevBuild = sameBuild ? record.build : recordedForBuild
      const registered = registeredPackage({ build: prevBuild }, buildId)
      if (bound && (verifiedPackage || registered) && !sameRegisteredPackage(verifiedPackage, registered)) {
        throw serviceError('核验时关联的构建包与当前登记不一致，未覆盖当前包的结果。', 409)
      }
      const {
        url = prevBuild?.url || selectedBuild?.pipeline_url || '',
        package_id = prevBuild?.package_id || '',
        package_sha256 = package_id === (prevBuild?.package_id || '') ? prevBuild?.package_sha256 || '' : '',
        notes = prevBuild?.notes || '',
      } = input.build || {}
      if (url && !/^https?:\/\//i.test(url)) throw serviceError('构建链接必须是 HTTP/HTTPS 地址')
      // A manual replacement under one build ID must not inherit old results,
      // including an A → B → A cycle when only the package label is available.
      const changed = package_id !== (prevBuild?.package_id || '') || package_sha256 !== (prevBuild?.package_sha256 || '')
      const revision = (prevBuild?.package_revision || 0) + Number(changed)
      const buildSnapshot = {
        ...(revision && { package_revision: revision }),
        ...(buildId ? { build_id: buildId } : {}),
        url: String(url),
        package_id: String(package_id),
        package_sha256: String(package_sha256),
        notes: String(notes),
        commits: structuredClone(prevBuild?.auto_job_id && prevBuild.commits?.length ? prevBuild.commits : commits),
        ...(prevBuild?.auto_job_id && package_id === prevBuild.package_id && package_sha256 === prevBuild.package_sha256
          ? { auto_job_id: prevBuild.auto_job_id, auto_request_id: prevBuild.auto_request_id,
              checkout_status: prevBuild.checkout_status, variant: prevBuild.variant } : {}),
      }
      if (input.verification) {
        const value = input.verification
        if (value.result !== 'not_run' && value.build &&
            ['build_id', 'package_id', 'package_sha256', 'auto_request_id', 'package_revision'].some(field =>
              (value.build[field] || '') !== (buildSnapshot[field] || ''))) {
          throw serviceError('原验证记录属于其他构建包，请核对当前包后重新填写本次验证结果。', 409)
        }
        if (record.point_state?.revised && (!sourceVerifyId || record.point_state.build_id === buildId)) {
          if (record.point_state.build_id !== buildId || !record.point_state.eligible_case_keys.includes(value.case_key))
            throw serviceError('本次桩点变更后，该构建或用例已失效，请使用有效桩点重新核验', 409)
          if (!buildSnapshot.package_id.trim() && !/^[0-9a-f]{64}$/i.test(buildSnapshot.package_sha256))
            throw serviceError('桩点已变更，请先登记新构建的包标识或 SHA-256', 409)
        }
        if (!record.case_keys.includes(value.case_key) || !['not_run', 'passed', 'failed', 'not_triggered'].includes(value.result)) throw serviceError('验证用例或结果无效')
        const executionStatus = ['completed', 'infra_error', 'not_run'].includes(value.execution_status)
          ? value.execution_status
          : (value.result === 'not_run' ? 'not_run' : 'completed')
        const riskVerdict = ['confirmed', 'excluded', 'not_triggered', 'blocked', 'unknown'].includes(value.risk_verdict)
          ? value.risk_verdict
          : (value.result === 'failed' ? 'confirmed' : value.result === 'passed' ? 'excluded' : value.result === 'not_triggered' ? 'not_triggered' : 'blocked')
        const validCombo = (
          (value.result === 'passed' && executionStatus === 'completed' && riskVerdict === 'excluded')
          || (value.result === 'failed' && ((executionStatus === 'completed' && riskVerdict === 'confirmed') || (executionStatus === 'infra_error' && ['unknown', 'blocked'].includes(riskVerdict))))
          || (value.result === 'not_triggered' && executionStatus === 'completed' && riskVerdict === 'not_triggered')
          || (value.result === 'not_run' && executionStatus === 'not_run' && ['blocked', 'unknown'].includes(riskVerdict))
        )
        if (!validCombo) {
          throw serviceError(`验证结果与风险结论组合无效：result=${value.result}, execution_status=${executionStatus}, risk_verdict=${riskVerdict}`)
        }
        const hits = String(value.hits || '')
        const verificationNotes = String(value.notes || '')
        const hitTrace = sourceVerifyId && value.result === 'passed' && hasReviewedTrace(record, value.case_key, reviewedTrace)
          ? reviewedTrace : null
        if (value.result === 'passed' && !hitTrace && !hasCaseHit(record, value.case_key, hits)) {
          throw serviceError('通过需要本用例的正命中计数。未命中请选择目标故障未触发，有独立命中轨迹请在真机核验中核对原文。')
        }
        if (value.result === 'passed' && !hasBusinessNotes(record, value.case_key, value.notes)) {
          throw serviceError('通过需要记录实际核对的业务结果或测试断言，不能只填写命中次数。')
        }
        let binding
        if (value.result === 'passed') {
          if (sourceVerifyId) binding = reviewedBinding
          else {
            const target = record.cases?.find(c => (c.case_key || c.projection_id) === value.case_key)
            const pointIds = casePointIds(record.result, value.case_key)
            const options = { pointIds, allowTotal: !(record.case_keys?.length > 1) }
            const hit = matchCounter([{ stdout: hits }], positiveHitCounts(hits, options), options)
            if (hit.error) throw serviceError(hit.error)
            const lines = verificationNotes.trim().split(/\r?\n/).filter(Boolean)
            const proof = checkResults(hit.row, lines, lines, target, { manual: true })
            if (proof.error) throw serviceError(proof.error)
          }
        }
        if (sourceVerifyId) {
          // A crash can happen after this write but before the live record saves its sync marker.
          // Compare only the last revision of this source: changing a verdict back is a real edit.
          const previous = record.verification.findLast(entry =>
            entry.source_verify_id === sourceVerifyId && entry.case_key === value.case_key
            && (entry.build?.build_id || null) === buildId)
          // Old task rows have no source ID. Keep their existing sync receipt valid.
          if (!previous && previouslySynced) return bound ? undefined : record
          if (previous && previous.result === value.result && previous.execution_status === executionStatus
            && previous.risk_verdict === riskVerdict && previous.notes === verificationNotes && previous.hits === hits
            && JSON.stringify(previous.hit_trace ?? null) === JSON.stringify(hitTrace)
            && JSON.stringify(previous.request_binding) === JSON.stringify(binding)) {
            return bound ? undefined : record
          }
          if (retryConfirmedAt && record.verification.some(entry => entry.case_key === value.case_key
            && (entry.build?.build_id || null) === buildId && entry.at > retryConfirmedAt)) {
            throw serviceError('该用例已有更新的实测记录，请人工核对后再确认归档', 409)
          }
        }
        record.verification.push({
          ...(sourceVerifyId ? { source_verify_id: sourceVerifyId } : {}),
          ...(hitTrace ? { hit_trace: hitTrace } : {}),
          ...(binding ? { request_binding: binding } : {}),
          case_key: value.case_key,
          result: value.result,
          execution_status: executionStatus,
          risk_verdict: riskVerdict,
          notes: verificationNotes,
          hits,
          build: structuredClone(buildSnapshot),
          at: new Date().toISOString(),
        })
      }
      record.build = buildSnapshot
      if (buildId) {
        record.build_metadata = {
          ...(record.build_metadata && typeof record.build_metadata === 'object' ? record.build_metadata : {}),
          [buildId]: structuredClone(buildSnapshot),
        }
      }
      const persisted = { ...record }
      delete persisted.latest_build
      delete persisted.latest_pushed_build
      delete persisted.pushed_builds
      await this.save(await this.directory(dataRoot, runId, taskId), persisted)
      if (bound) return
      return { ...persisted, latest_build: record.latest_build, latest_pushed_build: record.latest_pushed_build, pushed_builds: record.pushed_builds }
    })
  }
  async cancel(dataRoot, runId, taskId) {
    const operation = this.active.get(this.key(dataRoot, runId, taskId))
    if (operation) { operation.controller.abort(new Error('用户停止打桩任务')); await operation.done }
    return this.read(dataRoot, runId, taskId)
  }
  busy() { return this.active.size > 0 || this.queues.size > 0 }
  async dispose() {
    for (const operation of this.active.values()) operation.controller.abort(new Error('打桩任务已停止'))
    await Promise.allSettled([...this.active.values()].map(operation => operation.done))
    await Promise.allSettled(this.queues.values())
  }
}
