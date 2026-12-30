// One bare cache per knowledge source. All reads name an immutable commit.
// No working tree, Git attributes, checked-out scripts or repository hooks.
import { randomUUID } from 'node:crypto'
import { mkdir, lstat, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { plainAccount } from './knowledge-privacy.js'
import { disabledHooksPath } from './repositories/git-environment.js'
import { validateGitUrl } from './repositories/git-source.js'
import { resolveProjectGit, runProjectGit } from './repositories/project-git.js'

const limit = 64 * 1024 * 1024
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const failure = (message, code) => Object.assign(new Error(message), { code })
const rewind = () => failure('CodeHub 分支历史已回退或重写，保留上次同步的版本。请核对仓库和分支', 'CODEHUB_REWIND')
function oid(value) {
  if (typeof value !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) throw Error('知识提交标识无效')
  return value
}
function checkBranch(name) {
  if (typeof name !== 'string' || !name || name === 'HEAD' || name === '@' || name.startsWith('refs/') ||
      /^-|\.$|[\0-\x20\x7f~^:?*\[\\]|\.\.|@\{/.test(name) ||
      name.split('/').some(p => !p || p.startsWith('.') || p.endsWith('.lock'))) {
    throw Error('请填写有效的 CodeHub 分支名称')
  }
}
function checkPath(name) {
  if (typeof name !== 'string' || /[\0-\x1f\x7f\\:?*]/.test(name) ||
      name.split('/').some(p => !p || p === '.' || p === '..' || /^\.git$/i.test(p))) {
    throw Error('请使用知识库内的相对路径')
  }
  return name
}
export function validateCodeHubGit({ url, branch, directory }) {
  if (typeof url !== 'string' || !url || url.trim() !== url || /[\0-\x1f\x7f?#]/.test(url)) {
    throw Error('请填写不带查询参数或令牌的 CodeHub 仓库地址')
  }
  if (!path.isAbsolute(url)) {
    // A CodeHub HTTPS clone URL can name a login. Validate the raw authority
    // before removing it for the shared validator; Git still gets the original.
    const login = /^https:\/\/([^/]*)@/.exec(url)
    if (login && !plainAccount(login[1])) throw Error('HTTPS 地址只能填写普通用户名，密码或令牌请交给本机 Git 凭据管理器')
    validateGitUrl(login ? 'https://' + url.slice(login[0].length) : url)
  }
  checkBranch(branch)
  checkPath(directory)
  return { url, branch, directory }
}

// Git stderr may include the user's expanded insteadOf URL, SSH diagnostics or
// output from a remote hook. Never forward it into the UI or a task receipt.
function remoteFailure(detail, killed) {
  const transient = message => ({ message, retryable: true })
  if (killed || /timed out|connection timeout|curl 28\b|超时/i.test(detail)) return transient('连接超时，请检查内网连接和代理')
  if (/couldn't find remote ref|无法找到远程引用|找不到远程引用/i.test(detail)) return '未找到远端分支，请检查分支名称'
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(detail)) return '请核对本机 SSH 主机指纹'
  if (/Permission denied \([^)]*publickey|sign_and_send_pubkey|no supported authentication methods/i.test(detail)) {
    return 'SSH 公钥认证失败，请核对本机 SSH 密钥、代理和仓库授权'
  }
  const status = /(?:returned error:|HTTP(?:\/[\d.]+)?(?: code)?)\s+([45]\d\d)\b/i.exec(detail)?.[1]
  if (status === '407' || /could not resolve proxy|proxy authentication|CONNECT tunnel failed/i.test(detail)) {
    return '代理连接或认证失败，请核对本机 Git 代理配置'
  }
  if (/could not resolve host|name or service not known|temporary failure in name resolution|无法解析主机/i.test(detail)) return transient('无法解析仓库域名，请核对内网 DNS 和主机名')
  if (/(?:SSL|server|self-signed) certificate|certificate (?:verify|verification|has expired|file)|证书/i.test(detail) ||
      /CERT_TRUST_|SEC_E_(?:UNTRUSTED_ROOT|WRONG_PRINCIPAL|CERT_EXPIRED)|CRYPT_E_REVOCATION/i.test(detail)) {
    return 'HTTPS 证书校验失败，请核对仓库域名、证书有效期和本机 Git 信任的 CA'
  }
  if (/SSL_connect|SSL connection|TLS handshake|schannel:|gnutls_handshake/i.test(detail)) return 'TLS 握手失败，请核对 HTTPS 地址和代理配置'
  if (/unable to update url base from redirection|不能更新重定向/i.test(detail)) return '仓库地址被重定向，请核对 HTTPS 克隆地址和登录状态'
  if (status === '401') return 'HTTP 401 认证失败，请更新本机 Git 凭据'
  if (status === '403') return 'HTTP 403 拒绝访问，请核对当前 Git 账号的仓库权限'
  if (status === '404' || /repository .*not found|project .*could not be found|仓库.*(?:不存在|未找到)|找不到仓库/i.test(detail)) {
    return (status === '404' ? 'HTTP 404 ' : '') + '仓库不存在或当前账号不可见，请核对克隆地址和访问权限'
  }
  if (status) {
    const message = '服务器返回 HTTP ' + status + '，请核对 CodeHub 服务和网关状态'
    return ['408', '429', '500', '502', '503', '504'].includes(status) ? transient(message) : message
  }
  if (/could not read (?:username|password)|terminal prompts disabled|interactivity has been disabled|无法读取.*(?:用户名|密码)|终端提示.*禁用/i.test(detail)) {
    return 'Git 未能获取凭据，请先在本机终端用 git ls-remote 访问该仓库并通过 Git 凭据管理器登录'
  }
  if (/authentication failed|access denied|认证失败|身份验证失败|鉴权失败/i.test(detail)) return 'Git 认证失败，请更新本机 Git 凭据并核对仓库权限'
  if (/Permission denied|拒绝访问/i.test(detail)) return '请核对本机 Git 凭据、SSH 配置和仓库权限'
  if (/failed to connect|connection (?:refused|reset|closed)|no route to host|network is unreachable|无法连接/i.test(detail)) {
    return transient('无法连接仓库，请检查内网、地址和端口')
  }
  return '请在本机终端用 git ls-remote 检查仓库地址和 Git 访问权限'
}

function gitError(error, action) {
  const detail = String(error.stderr || '')
  if (error.code === 'ENOENT') return failure('未找到 Git，请检查本机 Git 安装和 PATH', 'GIT_MISSING')
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return Error('知识源响应过大，请缩小知识目录范围')
  if (/non-fast-forward|would clobber|非快进|会破坏现有的标签/i.test(detail)) return rewind()
  if (/Author identity unknown|tell me who you are|unable to auto-detect email|作者身份未知|无法自动探测邮件地址/i.test(detail)) {
    return Error('请在本机 Git 配置 user.name 和 user.email 后再投稿')
  }
  if (action === 'fetch' || action === 'push') {
    const reason = remoteFailure(detail.slice(-8192), error.killed)
    const result = failure('CodeHub ' + (action === 'fetch' ? '同步' : '投稿推送') + '失败，' + (reason.message || reason), 'CODEHUB_GIT_UNAVAILABLE')
    result.retryable = action === 'fetch' && reason.retryable === true
    return result
  }
  return failure('CodeHub 知识库 Git 操作失败（' + action + '）', 'CODEHUB_GIT_FAILED')
}

const diffArgs = ['--no-color', '--no-renames', '--no-ext-diff', '--no-textconv', '--name-status', '-z']
const fetchArgs = ['fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--']
const localRef = 'refs/pangea/fetched'

export function codeHubGit({ cache, url, branch, directory, signal, env = process.env }) {
  validateCodeHubGit({ url, branch, directory })
  if (!path.isAbsolute(cache)) throw Error('知识缓存需使用绝对路径')
  const prefix = directory + '/'
  const selector = ':(literal)' + prefix
  // Desktop's installed Git profile takes precedence. Standalone hosts apply
  // the same allowlist so their API tokens never enter a Git or SSH process.
  let profile, ready, checked
  const fallbackProfile = () => profile ??= resolveProjectGit({ ...process.env, ...env }, process.env)
  async function git(args, options) {
    signal?.throwIfAborted()
    try {
      const { stdout } = await runProjectGit(cache, args, await disabledHooksPath(), {
        fallbackProfile, timeout: ['fetch', 'push'].includes(args[0]) ? 120000 : 30000, maxBuffer: limit,
        signal, bare: args[0] !== 'init', ...options,
      })
      return stdout
    } catch (error) {
      signal?.throwIfAborted()
      throw gitError(error, args[0])
    }
  }
  async function init() {
    await mkdir(cache, { recursive: true, mode: 0o700 })
    if (!(await lstat(cache)).isDirectory()) throw Error('知识缓存不能是目录链接')
    const head = await lstat(path.join(cache, 'HEAD')).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!head) await git(['init', '--bare', '--quiet', '--template=', '.'])
    else if (!head.isFile() || (await git(['rev-parse', '--is-bare-repository'])).trim() !== 'true') {
      throw Error('请为团队知识库使用独立的 Git 缓存')
    }
  }
  const ensure = () => ready ??= init().catch(error => { ready = null; throw error })

  // A merge's second parent may contain an earlier published commit. Allowing
  // it as a cursor would give fresh and returning clients different revisions.
  async function firstParent(previous, commit) {
    oid(commit)
    if (!previous || oid(previous) === commit || checked === previous + ':' + commit) return
    const edges = await git(['rev-list', '--first-parent', '--boundary', previous + '..' + commit])
    if (!edges.split('\n').includes('-' + previous)) throw rewind()
    checked = previous + ':' + commit
  }
  function relative(name) {
    if (!name?.startsWith(prefix)) throw Error('变更路径不在知识目录中')
    return checkPath(name.slice(prefix.length))
  }
  function change(row, status, file) {
    if (!/^[AMDT]$/.test(status)) throw Error('无法读取知识文件变更类型')
    row[status === 'D' ? 'deleted' : 'changed'].push(relative(file))
  }
  async function fetch(previous = '') {
    await ensure()
    // A fetch cursor is not a publication cursor. Validate against the last
    // accepted commit, so a corrected upstream can recover from a rejected tip.
    await git([...fetchArgs, url, 'refs/heads/' + branch + ':' + localRef])
    const commit = oid((await git(['rev-parse', '--verify', localRef])).trim())
    const result = { commit, full: !previous, changed: [], deleted: [] }
    if (previous === commit) return result
    await firstParent(previous, commit)
    if (!previous) {
      const names = await git(['ls-tree', '-r', '-z', '--name-only', commit, '--', selector])
      result.changed = names.split('\0').filter(Boolean).map(relative)
    } else {
      const fields = (await git(['diff', ...diffArgs, previous, commit, '--', selector])).split('\0')
      for (let i = 0; i < fields.length - 1; i += 2) change(result, fields[i], fields[i + 1])
    }
    return result
  }
  async function history(previous, commit) {
    await ensure()
    await firstParent(previous, commit)
    if (previous === commit) return []
    const range = previous ? previous + '..' + commit : commit
    const log = await git(['log', '--first-parent', '--diff-merges=first-parent', '--root', '--no-show-signature', '--no-decorate', '--no-notes',
      '--format=%x00%H%x00%ct', ...diffArgs, range, '--', selector])
    const fields = log.split('\0'), rows = []
    for (let i = 0; i < fields.length - 1;) {
      if (fields[i++] !== '') throw Error('知识库历史格式无效')
      const row = { commit: oid(fields[i++]), at: new Date(Number(fields[i++]) * 1000).toISOString(), changed: [], deleted: [] }
      while (fields[i]) change(row, fields[i++].trim(), fields[i++])
      if (row.changed.length || row.deleted.length) rows.push(row)
    }
    return rows.reverse()
  }
  async function readMany(commit, paths) {
    oid(commit)
    const out = new Map(), wanted = new Set([...paths].map(checkPath))
    if (!wanted.size) return out
    await ensure()
    // For large selections enumerate metadata once to stay under Windows'
    // command-line limit. cat-file reads only the selected, regular blobs.
    const names = [...wanted].map(p => selector + p)
    const spec = names.join(' ').length > 12000 ? [selector] : names
    const listing = await git(['ls-tree', '-r', '-l', '-z', commit, '--', ...spec])
    let batch = [], bytes = 0
    async function flush() {
      if (!batch.length) return
      const data = await git(['cat-file', '--batch', '--buffer'], {
        input: batch.map(item => item.hash + '\n').join(''), encoding: 'buffer',
      })
      let offset = 0
      for (const { file, hash, size } of batch) {
        const end = data.indexOf(10, offset)
        if (end < 0 || data.toString('ascii', offset, end) !== hash + ' blob ' + size || data[end + 1 + size] !== 10) {
          throw Error('知识文件读取不完整')
        }
        try { out.set(file, utf8.decode(data.subarray(end + 1, end + 1 + size))) }
        catch { throw Error('知识文件不是有效的 UTF-8 文本') }
        offset = end + 2 + size
      }
      batch = []
      bytes = 0
    }
    for (const line of listing.split('\0')) {
      if (!line) continue
      const split = line.indexOf('\t'), file = line.slice(split + 1 + prefix.length)
      if (!wanted.has(file)) continue
      const [mode, type, hash, length] = line.slice(0, split).split(/\s+/)
      const size = Number(length)
      if (type !== 'blob' || !/^100(644|755)$/.test(mode) || !Number.isSafeInteger(size) || size >= limit) {
        throw Error('知识文件需为普通文件，不能是链接、子模块或超大文件')
      }
      if (bytes + size + 96 > limit / 2) await flush()
      batch.push({ file: relative(line.slice(split + 1)), hash: oid(hash), size })
      bytes += size + 96
    }
    await flush()
    if (out.size !== wanted.size) throw failure('提交中缺少指定知识文件', 'ENOENT')
    return out
  }
  async function read(commit, file) {
    return (await readMany(commit, [file])).get(file)
  }

  // CodeArts can return an abbreviated or single-file patch. Inspect both
  // remote tips in a private namespace without advancing the sync cursor.
  async function reviewDiff({ branch: proposal, sha }) {
    oid(sha)
    if (typeof proposal !== 'string' || !/^pangea\/knowledge\/[A-Za-z0-9_-]+$/.test(proposal) ||
        proposal.toLowerCase() === branch.toLowerCase()) throw Error('无效的知识贡献分支')
    await ensure()
    const ref = 'refs/pangea/review/' + randomUUID()
    const target = ref + '/target', head = ref + '/head'
    try {
      await git([...fetchArgs, url, 'refs/heads/' + branch + ':' + target, 'refs/heads/' + proposal + ':' + head])
      if ((await git(['rev-parse', '--verify', head])).trim() !== sha) throw Error('MR 的提交已变化，请刷新差异后重新审核')
      const base = (await git(['merge-base', '--all', target, sha])).trim()
      if (base.length !== sha.length) throw Error('MR 无法确定唯一合并基线，请在 CodeHub 核对')
      const args = ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--no-relative', '--ignore-submodules=none']
      // Never filter the raw diff to the knowledge prefix: that would hide
      // deletions, moves or unrelated changes that would also be merged.
      const raw = await git([...args, '--raw', '-z', oid(base), sha, '--'], { encoding: 'buffer' })
      const fields = utf8.decode(raw).split('\0')
      for (let i = 0; i < fields.length - 1; i += 2) {
        if (!/^:(?:100644|100755|000000) (?:100644|100755|000000) \w+ \w+ [AMD]$/.test(fields[i])) {
          throw Error('MR 含链接、子模块或其他非普通文件，请在 CodeHub 核对')
        }
        if (!fields[i + 1]?.startsWith(prefix)) throw Error('MR 包含知识目录外的文件，请在 CodeHub 核对')
        relative(fields[i + 1])
      }
      const bytes = await git(['-c', 'core.quotePath=false', ...args, '--patch', '--binary', base, sha, '--'],
        { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 })
      let patch
      try { patch = utf8.decode(bytes) }
      catch { throw Error('MR 含非 UTF-8 文本，请在 CodeHub 核对') }
      if (!patch || patch.includes('\0') || /^GIT binary patch$/m.test(patch) ||
          patch.match(/^diff --git /gm)?.length !== (fields.length - 1) / 2) {
        throw Error('MR 的差异不完整或包含二进制文件，请在 CodeHub 核对')
      }
      return patch
    } finally {
      await git(['update-ref', '--stdin'], { input: 'delete ' + target + '\ndelete ' + head + '\n' }).catch(() => {})
    }
  }

  async function push({ base, branch: proposal, message, files }) {
    oid(base)
    checkBranch(proposal)
    if (proposal.toLowerCase() === branch.toLowerCase()) throw Error('知识贡献必须使用独立分支')
    if (typeof message !== 'string' || !message.trim() || message.includes('\0')) throw Error('缺少投稿说明')
    const changes = Object.entries(files)
    if (!changes.length) throw Error('没有可提交的知识变更')
    await ensure()
    const work = await mkdtemp(path.join(cache, 'proposal-'))
    const index = { indexFile: path.join(work, 'index') }
    try {
      await git(['read-tree', base], index)
      let records = ''
      for (const [file, body] of changes) {
        const name = prefix + checkPath(file)
        if (body !== null && typeof body !== 'string') throw Error('投稿内容需为文本')
        const entry = body === null ? '0 ' + '0'.repeat(base.length) :
          '100644 ' + oid((await git(['hash-object', '-w', '--no-filters', '--stdin'], { input: body })).trim())
        records += entry + '\t' + name + '\0'
      }
      await git(['update-index', '-z', '--index-info'], { ...index, input: records })
      const tree = oid((await git(['write-tree'], index)).trim())
      if ((await git(['rev-parse', base + '^{tree}'])).trim() === tree) throw Error('没有可提交的知识变更')
      const commit = oid((await git(['commit-tree', tree, '-p', base, '-F', '-'], { input: message.trim() + '\n' })).trim())
      const target = 'refs/heads/' + proposal
      try {
        // An empty expected value is a create-only lease. A normal push could
        // otherwise advance a pre-existing branch that happens to point at base.
        await git(['push', '--porcelain', '--force-with-lease=' + target + ':', '--', url, commit + ':' + target])
        return { commit }
      } catch (error) {
        // The server might already have accepted the exact proposal before the
        // response was lost. Reconcile by parent, tree and message, never reset.
        const ref = 'refs/pangea/recheck/' + randomUUID()
        try {
          await git([...fetchArgs, url, target + ':' + ref]).catch(() => { throw error })
          const [existing, parent, existingTree, ...body] = (await git(['show', '-s', '--no-show-signature', '--no-decorate', '--no-color', '--no-notes',
            '--format=%H%n%P%n%T%n%B', ref])).split('\n')
          if (parent === base && existingTree === tree && body.join('\n').trim() === message.trim()) {
            return { commit: oid(existing) }
          }
          throw failure('该投稿分支已有其他内容，未覆盖远端提交', 'CODEHUB_CONFLICT')
        } finally {
          await git(['update-ref', '-d', ref]).catch(() => {})
        }
      }
    } finally {
      await rm(work, { recursive: true, force: true, maxRetries: 3 })
    }
  }
  return { fetch, history, read, readMany, push, reviewDiff }
}
