import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerProtectedKnowledgePackRoot } from './report-policy.js'
import { disabledHooksPath, withGitLongPaths } from './repositories/git-environment.js'

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_VENDOR_ROOT = path.resolve(THIS_DIR, '..', 'vendor', 'pangea-verify')
const DEFAULT_SIBLING_ROOT = path.resolve(THIS_DIR, '..', '..', '..', '..', 'pangea-verify')

let cachedModule = null
let cachedRoot = ''

const posixPath = value => String(value ?? '').replaceAll('\\', '/')
const redactGitCredentials = value => String(value ?? '').replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/g, '$1***@')

export function validateKnowledgePackGitUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (raw.startsWith('-') || /[\x00-\x1f\x7f]/.test(raw)) {
    throw new Error('知识包 Git 仓库地址格式无效')
  }
  if (/^https?:\/\//i.test(raw)) {
    let parsed
    try {
      parsed = new URL(raw)
    } catch {
      throw new Error('知识包 Git 仓库地址格式无效')
    }
    if (parsed.username || parsed.password) {
      throw new Error('知识包 Git 仓库地址请勿包含明文账号密码，请使用本机 Git 凭据或直接指定本地已克隆目录')
    }
  }
  return raw
}

async function runGit(args, { cwd = undefined, timeoutMs = 60_000 } = {}) {
  const hooksPath = await disabledHooksPath()
  return withGitLongPaths(
    env => new Promise((resolve, reject) => {
      execFile(
        'git',
        ['-c', `core.hooksPath=${hooksPath}`, '-c', 'core.longpaths=true', ...args],
        {
          cwd,
          timeout: timeoutMs,
          windowsHide: true,
          env: {
            ...env,
            GIT_TERMINAL_PROMPT: '0',
            GCM_INTERACTIVE: 'never',
            GIT_LFS_SKIP_SMUDGE: '1',
          },
        },
        (err, stdout, stderr) => {
          if (err) {
            const detail = redactGitCredentials(String(stderr || stdout || err.message || '').trim())
            reject(new Error(detail || `git ${args[0] || ''} 失败`))
            return
          }
          resolve({ stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() })
        },
      )
    }),
    { cwd },
  )
}

export function defaultKnowledgePackDir(dataRoot) {
  if (!dataRoot) return ''
  return path.join(path.resolve(dataRoot), 'knowledge-pack')
}

export function defaultOfficialKnowledgePackDir(dataRoot) {
  if (!dataRoot) return ''
  return path.join(path.resolve(dataRoot), 'official-knowledge-pack')
}

export function verifySettingsPath(dataRoot) {
  return path.join(path.resolve(dataRoot), '.pangea', 'verify-settings.json')
}

export function verifyTrainerSessionsPath(dataRoot) {
  return path.join(path.resolve(dataRoot), '.pangea', 'verify-trainer-sessions.json')
}

export function verifyTopologyStorePath(dataRoot) {
  return path.join(path.resolve(dataRoot), '.pangea', 'verify-topologies.json')
}

async function writeAtomicJsonFile(filePath, payload) {
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  await writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  await rename(tmp, filePath)
}

export function resolvePangeaVerifyRoot({ moduleRoot = '' } = {}) {
  const candidates = [
    moduleRoot,
    PLUGIN_VENDOR_ROOT,
    process.env.PANGEA_VERIFY_ROOT || '',
    DEFAULT_SIBLING_ROOT,
  ].map(v => String(v || '').trim()).filter(Boolean)

  for (const dir of candidates) {
    const abs = path.resolve(dir)
    if (existsSync(path.join(abs, 'src', 'index.js'))) {
      return abs
    }
  }
  return ''
}

export async function loadPangeaVerify({ moduleRoot = '' } = {}) {
  const root = resolvePangeaVerifyRoot({ moduleRoot })
  if (root) {
    if (cachedModule && cachedRoot === root) return { root, mod: cachedModule }
    const entryUrl = pathToFileURL(path.join(root, 'src', 'index.js')).href
    const mod = await import(entryUrl)
    cachedRoot = root
    cachedModule = mod
    return { root, mod }
  }
  try {
    const mod = await import('pangea-verify')
    return { root: 'package:pangea-verify', mod }
  } catch {
    return null
  }
}

export async function readVerifySettings(dataRoot) {
  const fallbackDir = String(process.env.PANGEA_VERIFY_KNOWLEDGE_PACK || '').trim() || defaultKnowledgePackDir(dataRoot)
  const envOfficialDir = String(process.env.PANGEA_VERIFY_OFFICIAL_KNOWLEDGE_PACK || '').trim()
  const defaultOfficialDir = dataRoot ? defaultOfficialKnowledgePackDir(dataRoot) : ''
  if (!dataRoot) {
    if (fallbackDir) registerProtectedKnowledgePackRoot(fallbackDir)
    if (envOfficialDir) registerProtectedKnowledgePackRoot(envOfficialDir)
    return {
      knowledge_pack_dir: fallbackDir,
      official_knowledge_pack_dir: envOfficialDir,
      official_git_url: '',
      official_git_branch: '',
      custom: Boolean(process.env.PANGEA_VERIFY_KNOWLEDGE_PACK),
    }
  }
  let stored = null
  try {
    stored = JSON.parse(await readFile(verifySettingsPath(dataRoot), 'utf8'))
  } catch (error) {
    if (error?.code !== 'ENOENT') stored = null
  }
  const configured = typeof stored?.knowledge_pack_dir === 'string' && stored.knowledge_pack_dir.trim()
    ? path.resolve(stored.knowledge_pack_dir.trim())
    : ''
  const effective = configured || fallbackDir
  const configuredOfficial = typeof stored?.official_knowledge_pack_dir === 'string' && stored.official_knowledge_pack_dir.trim()
    ? path.resolve(stored.official_knowledge_pack_dir.trim())
    : ''
  const officialGitUrl = typeof stored?.official_git_url === 'string' ? stored.official_git_url.trim() : ''
  const officialGitBranch = typeof stored?.official_git_branch === 'string' ? stored.official_git_branch.trim() : ''
  const effectiveOfficial = configuredOfficial
    || (envOfficialDir ? path.resolve(envOfficialDir) : '')
    || ((officialGitUrl || (defaultOfficialDir && existsSync(defaultOfficialDir))) ? defaultOfficialDir : '')

  if (effective) registerProtectedKnowledgePackRoot(effective)
  if (effectiveOfficial) registerProtectedKnowledgePackRoot(effectiveOfficial)
  return {
    knowledge_pack_dir: effective,
    official_knowledge_pack_dir: effectiveOfficial,
    official_git_url: officialGitUrl,
    official_git_branch: officialGitBranch,
    custom: Boolean(configured),
    ...(stored?.updated_at ? { updated_at: stored.updated_at } : {}),
  }
}

export async function saveVerifySettings(dataRoot, patch = {}) {
  if (!dataRoot) throw new Error('data_root 不能为空')
  const existing = await readVerifySettings(dataRoot)
  const hasLocalPatch = Object.hasOwn(patch, 'knowledge_pack_dir')
  const rawDir = hasLocalPatch
    ? (typeof patch.knowledge_pack_dir === 'string' ? patch.knowledge_pack_dir.trim() : '')
    : (existing.custom ? existing.knowledge_pack_dir : '')
  const resolvedDir = rawDir ? path.resolve(rawDir) : defaultKnowledgePackDir(dataRoot)

  const rawOfficialDir = Object.hasOwn(patch, 'official_knowledge_pack_dir')
    ? (typeof patch.official_knowledge_pack_dir === 'string' ? patch.official_knowledge_pack_dir.trim() : '')
    : (existing.official_knowledge_pack_dir || '')
  const rawGitUrl = Object.hasOwn(patch, 'official_git_url')
    ? (typeof patch.official_git_url === 'string' ? patch.official_git_url.trim() : '')
    : (existing.official_git_url || '')
  const officialGitUrl = validateKnowledgePackGitUrl(rawGitUrl)
  const officialGitBranch = Object.hasOwn(patch, 'official_git_branch')
    ? (typeof patch.official_git_branch === 'string' ? patch.official_git_branch.trim() : '')
    : (existing.official_git_branch || '')
  const resolvedOfficialDir = rawOfficialDir
    ? path.resolve(rawOfficialDir)
    : (officialGitUrl ? defaultOfficialKnowledgePackDir(dataRoot) : '')
  if (resolvedOfficialDir && resolvedOfficialDir === resolvedDir) {
    throw new Error('官方只读知识包目录不能与本地个人层目录相同，请保持双目录物理隔离')
  }

  await mkdir(resolvedDir, { recursive: true })
  registerProtectedKnowledgePackRoot(resolvedDir)
  if (resolvedOfficialDir) registerProtectedKnowledgePackRoot(resolvedOfficialDir)

  const file = verifySettingsPath(dataRoot)
  const payload = {
    schema_version: 1,
    knowledge_pack_dir: rawDir ? resolvedDir : '',
    official_knowledge_pack_dir: rawOfficialDir ? resolvedOfficialDir : '',
    official_git_url: officialGitUrl,
    official_git_branch: officialGitBranch,
    updated_at: new Date().toISOString(),
  }
  await writeAtomicJsonFile(file, payload)
  return {
    knowledge_pack_dir: resolvedDir,
    official_knowledge_pack_dir: resolvedOfficialDir,
    official_git_url: officialGitUrl,
    official_git_branch: officialGitBranch,
    custom: Boolean(rawDir),
    updated_at: payload.updated_at,
  }
}

export async function inspectGitRepoStatus(dir) {
  if (!dir || !existsSync(path.join(dir, '.git'))) return null
  try {
    const [branchRes, shaRes, remoteRes] = await Promise.all([
      runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
      runGit(['rev-parse', '--short', 'HEAD'], { cwd: dir, timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
      runGit(['remote', 'get-url', 'origin'], { cwd: dir, timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
    ])
    return {
      is_git_repo: true,
      branch: branchRes.stdout || '',
      head_sha: shaRes.stdout || '',
      remote_url: redactGitCredentials(remoteRes.stdout || ''),
    }
  } catch {
    return null
  }
}

export async function syncOfficialKnowledgePack(dataRoot, { gitUrl = '', branch = '', officialDir = '' } = {}) {
  if (!dataRoot) throw new Error('data_root 不能为空')
  const settings = await readVerifySettings(dataRoot)
  const requestedOfficialDir = String(officialDir || '').trim()
  const targetDir = requestedOfficialDir
    ? path.resolve(requestedOfficialDir)
    : (settings.official_knowledge_pack_dir || defaultOfficialKnowledgePackDir(dataRoot))
  if (settings.knowledge_pack_dir && targetDir === path.resolve(settings.knowledge_pack_dir)) {
    throw new Error('官方只读知识包目录不能与本地个人层目录相同，请保持双目录物理隔离')
  }

  const rawGitUrl = String(gitUrl || '').trim()
  const hasExistingPlainOfficialDir = Boolean(
    requestedOfficialDir
    && !rawGitUrl
    && existsSync(targetDir)
    && !existsSync(path.join(targetDir, '.git')),
  )
  const effectiveUrl = validateKnowledgePackGitUrl(
    rawGitUrl || (hasExistingPlainOfficialDir ? '' : settings.official_git_url) || '',
  )
  const effectiveBranch = String(branch || settings.official_git_branch || '').trim()

  const persistSettings = async () => {
    if (
      effectiveUrl !== settings.official_git_url
      || effectiveBranch !== settings.official_git_branch
      || targetDir !== settings.official_knowledge_pack_dir
      || !settings.official_knowledge_pack_dir
    ) {
      await saveVerifySettings(dataRoot, {
        official_knowledge_pack_dir: targetDir,
        official_git_url: effectiveUrl,
        official_git_branch: effectiveBranch,
      })
    }
    registerProtectedKnowledgePackRoot(targetDir)
  }

  const hasGit = existsSync(path.join(targetDir, '.git'))
  let action = 'pulled'
  if (!hasGit) {
    if (!effectiveUrl) {
      let isDir = false
      try {
        isDir = (await stat(targetDir)).isDirectory()
      } catch {
        isDir = false
      }
      if (!isDir) {
        throw new Error('请先填写内网官方知识包 Git 仓库地址，或指定本机已克隆的有效官方知识包目录')
      }
      await persistSettings()
      return {
        ok: true,
        action: 'linked',
        dir: targetDir,
        git: null,
        message: '已挂载本机官方只读知识包目录',
      }
    }
    await persistSettings()
    await mkdir(path.dirname(targetDir), { recursive: true })
    const cloneArgs = ['clone', '--single-branch']
    if (effectiveBranch) cloneArgs.push('--branch', effectiveBranch)
    cloneArgs.push(effectiveUrl, targetDir)
    await runGit(cloneArgs, { timeoutMs: 120_000 })
    action = 'cloned'
  } else {
    await persistSettings()
    const { stdout: remoteOut } = await runGit(['remote'], { cwd: targetDir, timeoutMs: 5000 })
    const remotes = remoteOut.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
    if (remotes.includes('origin')) {
      await runGit(['pull', '--ff-only'], { cwd: targetDir, timeoutMs: 120_000 })
      action = 'pulled'
    } else {
      action = 'linked'
    }
  }

  const gitInfo = await inspectGitRepoStatus(targetDir)
  return {
    ok: true,
    action,
    dir: targetDir,
    git: gitInfo,
    message: action === 'cloned'
      ? `已克隆官方知识包到只读层（${gitInfo?.branch || 'default'} @ ${gitInfo?.head_sha || ''}）`
      : action === 'linked'
        ? `已挂载本机官方 Git 知识包目录（${gitInfo?.branch || 'default'} @ ${gitInfo?.head_sha || ''}）`
        : `已同步官方知识包最新更新（${gitInfo?.branch || 'default'} @ ${gitInfo?.head_sha || ''}）`,
  }
}

export async function readTrainerSessions(dataRoot) {
  if (!dataRoot) return []
  try {
    const parsed = JSON.parse(await readFile(verifyTrainerSessionsPath(dataRoot), 'utf8'))
    return Array.isArray(parsed?.sessions) ? parsed.sessions : []
  } catch (err) {
    if (err?.code === 'ENOENT') return []
    return []
  }
}

export async function recordTrainerSession(dataRoot, sessionMeta) {
  if (!dataRoot || !sessionMeta?.session_id) return []
  const existing = await readTrainerSessions(dataRoot)
  const filtered = existing.filter(s => s.session_id !== sessionMeta.session_id)
  const next = [{ ...sessionMeta, updated_at: new Date().toISOString() }, ...filtered].slice(0, 30)
  await writeAtomicJsonFile(verifyTrainerSessionsPath(dataRoot), { schema_version: 1, sessions: next })
  return next
}

export const DEFAULT_STORAGE_DOMAIN_PRESETS = Object.freeze([
  {
    id: 'array-pgd-anytest',
    title: 'pgd 交互与 anytest 单行发送规范',
    always_on: true,
    trigger_tools: ['pgd', 'anytest'],
    summary: '直接运行 pgd 会进入 ">" 交互命令行；单行非交互命令首选 anytest 直接发送。',
    conventions: [
      '直接敲 pgd 会进入 ">" 交互命令行，严禁在无标准输入的情况下通过 exec 裸跑 pgd 导致超时挂起。',
      '非交互单行执行 pgd 命令首选：anytest <pgd子命令>（无需手工处理交互提示符）。',
      '若环境无 anytest 或必须多步交互，改用受控网关 interactive PTY，等待 ">" 提示符发送命令并在收尾发送退出指令。',
    ],
    examples: [
      'anytest show port',
    ],
  },
  {
    id: 'array-diagnose-usr-diagsh',
    title: 'diagnose_usr 交互与 diagsh 模块直连规范（*21 devm / *12 appdata）',
    always_on: true,
    trigger_tools: ['diagnose_usr', 'diagsh'],
    summary: '直接运行 diagnose_usr 会进入 ">" 交互命令行；单行非交互首选 diagsh --attach 挂载目标进程模块执行。',
    conventions: [
      '直接敲 diagnose_usr 会进入 ">" 交互命令行，严禁无输入裸跑 exec 导致卡死在 ">" 提示符。',
      '单行非交互执行首选：diagsh \'--attach=*<模块号>\' --cmd="<diagnose_usr命令>"（--attach 参数务必加单引号防止 shell 展开星号 *）。',
      '--attach=*21 对应 devm 进程：用于 PCIe、FRU、板卡及底层硬件设备类查询与控制命令。',
      '--attach=*12 对应 appdata 进程：用于 DTOE、iSCSI、NTT 等用户态协议与应用层诊断/控制命令。',
    ],
    examples: [
      'diagsh \'--attach=*21\' --cmd="<devm诊断命令>"',
      'diagsh \'--attach=*12\' --cmd="<appdata/dtoe/iscsi/ntt命令>"',
    ],
  },
  {
    id: 'smartnic-hinicadm-tools',
    title: '板卡/智能网卡诊断工具规范（ethtool / hinicadm3 / hinicadm）',
    always_on: true,
    trigger_tools: ['hinicadm3', 'hinicadm', 'ethtool'],
    summary: '除常规 Linux ethtool 外，智能网卡按芯片代际分别使用 hinicadm3（1823 卡）或 hinicadm（1822 卡）。',
    conventions: [
      '先查看 preflight.snapshots[target].tool_paths 确认当前节点在位工具，严禁无谓试错或刷 --help。',
      '1823 卡件使用 hinicadm3 开头命令；1822 卡件使用 hinicadm 开头命令；常规标准网口使用 ethtool。',
      '涉及修改网口/卡件状态的变更操作前，须先调用 register-cleanup 解锁 ARMED，且严禁触碰管理网口。',
    ],
    examples: [
      'hinicadm3 info',
      'hinicadm info',
    ],
  },
  {
    id: 'platform-itest-nas',
    title: '平台 itest 用户态模拟业务规范',
    trigger_tools: ['itest'],
    summary: '阵列间文件存储/NAS 场景常由平台 itest 在用户态模拟，节点上可能无常规 Linux mount.nfs/smbd/fio。',
    conventions: [
      '在 host 或 array 上未发现标准 Linux NFS/SMB 命令或进程时，不得直接判 blocked，应检查双端 tool_paths 中的 itest 与 pgd/diagnose_usr。',
    ],
  },
])

export function environmentToVerifyTopology(environment, resolvedHosts = {}) {
  if (!environment || typeof environment !== 'object') return null
  const nodes = {}
  if (environment.host) {
    const h = resolvedHosts.host || {}
    const ep = environment.host
    const rawProt = ep.protected && typeof ep.protected === 'object' ? ep.protected : {}
    const rawTest = ep.test_resources && typeof ep.test_resources === 'object' ? ep.test_resources : {}
    const hostProbeTools = [...new Set(['hinicadm3', 'hinicadm', ...(ep.probe_tools || [])])]
    nodes.host = {
      id: 'host',
      role: 'host',
      ssh: {
        ip: h.host || ep.ip || '',
        port: h.port ?? ep.port ?? 22,
        username: h.user || ep.username || '',
        auth_kind: ep.auth_kind === 'key' ? 'key' : 'password',
        ...(h.auth?.password ? { password: h.auth.password } : {}),
        ...(h.auth?.keyPath ? { key_path: h.auth.keyPath } : {}),
        ...(h.auth?.passphrase ? { passphrase: h.auth.passphrase } : {}),
        ...(ep.default_workdir ? { default_workdir: ep.default_workdir } : {}),
        probe_tools: hostProbeTools,
      },
      protected: {
        mgmt_ips: [...new Set([...(rawProt.mgmt_ips || []), h.host || ep.ip || ''].filter(Boolean))],
        mgmt_nics: [...(rawProt.mgmt_nics || [])],
        boot_disks: [...(rawProt.boot_disks || [])],
        ...(rawProt.strict_isolation === true ? { strict_isolation: true } : {}),
      },
      test_resources: {
        data_nics: [...(rawTest.data_nics || [])],
        data_ips: [...(rawTest.data_ips || [])],
        ...(Array.isArray(rawTest.port_slots) && rawTest.port_slots.length ? { port_slots: [...rawTest.port_slots] } : {}),
        block_devices: [...(rawTest.block_devices || [])],
        processes: [...(rawTest.processes || [])],
        paths: [...new Set(['/dev/shm', ...(rawTest.paths || [])])],
        allow_reboot: rawTest.allow_reboot === true,
      },
      vars: {},
    }
  }
  if (environment.array) {
    const a = resolvedHosts.array || {}
    const ep = environment.array
    const rawProt = ep.protected && typeof ep.protected === 'object' ? ep.protected : {}
    const rawTest = ep.test_resources && typeof ep.test_resources === 'object' ? ep.test_resources : {}
    const arrayProbeTools = [...new Set(['pgd', 'anytest', 'diagnose_usr', 'diagsh', 'hinicadm3', 'hinicadm', 'itest', ...(ep.probe_tools || [])])]
    nodes.array = {
      id: 'array',
      role: 'controller',
      ssh: {
        ip: a.host || ep.ip || '',
        port: a.port ?? ep.port ?? 22,
        username: a.user || ep.username || '',
        auth_kind: ep.auth_kind === 'key' ? 'key' : 'password',
        ...(a.auth?.password ? { password: a.auth.password } : {}),
        ...(a.auth?.keyPath ? { key_path: a.auth.keyPath } : {}),
        ...(a.auth?.passphrase ? { passphrase: a.auth.passphrase } : {}),
        ...(ep.default_process ? { default_process: ep.default_process } : {}),
        ...(Array.isArray(ep.default_log_paths) ? { default_log_paths: ep.default_log_paths } : {}),
        probe_tools: arrayProbeTools,
        probe_dirs: ['/OSM/bin', '/OSM/sbin', '/OSM/script', '/usr/local/bin', '/opt/bin', '/sbin', '/usr/sbin'],
      },
      protected: {
        mgmt_ips: [...new Set([...(rawProt.mgmt_ips || []), a.host || ep.ip || ''].filter(Boolean))],
        mgmt_nics: [...(rawProt.mgmt_nics || [])],
        boot_disks: [...(rawProt.boot_disks || [])],
        ...(rawProt.strict_isolation === true ? { strict_isolation: true } : {}),
      },
      test_resources: {
        data_nics: [...(rawTest.data_nics || [])],
        data_ips: [...(rawTest.data_ips || [])],
        ...(Array.isArray(rawTest.port_slots) && rawTest.port_slots.length ? { port_slots: [...rawTest.port_slots] } : {}),
        block_devices: [...(rawTest.block_devices || [])],
        processes: [...new Set([...(ep.default_process ? [ep.default_process] : []), ...(rawTest.processes || [])])],
        paths: [...new Set(['/dev/shm', ...(rawTest.paths || [])])],
        allow_reboot: rawTest.allow_reboot === true,
      },
      vars: {},
    }
  }
  return {
    schema_version: 1,
    id: environment.id || 'env-bridged',
    name: environment.name || 'Bridged Environment',
    nodes,
    vars: { _pangea_env_managed: '1' },
  }
}

export async function syncEnvironmentsToTopologyStore(environmentsStore, targetStorePath, { moduleRoot = '' } = {}) {
  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.TopologyStore || !environmentsStore) return { synced: 0, pruned: 0, store_path: targetStorePath }
  const targetStore = new loaded.mod.TopologyStore(targetStorePath)
  const listed = await environmentsStore.list()
  const activeIds = new Set()
  let synced = 0
  for (const item of listed || []) {
    const resolved = await environmentsStore.getResolved?.(item.id)
    if (!resolved) continue
    const resolvedHosts = {}
    if (resolved.host?.ip) {
      resolvedHosts.host = {
        host: resolved.host.ip,
        port: resolved.host.port ?? 22,
        user: resolved.host.username,
        auth: resolved.host.auth_kind === 'key'
          ? { kind: 'key', keyPath: resolved.host.key_path, ...(resolved.host.passphrase ? { passphrase: resolved.host.passphrase } : {}) }
          : { kind: 'password', password: resolved.host.password },
      }
    }
    if (resolved.array?.ip) {
      resolvedHosts.array = {
        host: resolved.array.ip,
        port: resolved.array.port ?? 22,
        user: resolved.array.username,
        auth: resolved.array.auth_kind === 'key'
          ? { kind: 'key', keyPath: resolved.array.key_path, ...(resolved.array.passphrase ? { passphrase: resolved.array.passphrase } : {}) }
          : { kind: 'password', password: resolved.array.password },
      }
    }
    const topo = environmentToVerifyTopology(resolved, resolvedHosts)
    if (!topo || Object.keys(topo.nodes || {}).length === 0) continue
    try {
      await targetStore.save(topo)
      activeIds.add(topo.id)
      synced += 1
    } catch {}
  }
  let pruned = 0
  try {
    const existingTopos = await targetStore.list()
    for (const existing of existingTopos || []) {
      const isManaged = existing?.vars?._pangea_env_managed === '1'
      if (isManaged && !activeIds.has(existing.id)) {
        await targetStore.remove(existing.id)
        pruned += 1
      }
    }
  } catch {}
  return { synced, pruned, store_path: targetStore.file }
}

export async function buildKnowledgeContextForLiveVerification({
  dataRoot = '',
  packDir = '',
  officialPackDir = '',
  targets = [],
  environment = null,
  instructions = '',
  detectedTools = [],
  presetProfiles = DEFAULT_STORAGE_DOMAIN_PRESETS,
  moduleRoot = '',
} = {}) {
  const settings = dataRoot ? await readVerifySettings(dataRoot) : null
  let effectivePackDir = String(packDir || '').trim()
  if (!effectivePackDir && settings) {
    effectivePackDir = settings.knowledge_pack_dir
  } else if (!effectivePackDir) {
    effectivePackDir = String(process.env.PANGEA_VERIFY_KNOWLEDGE_PACK || '').trim()
  }
  const effectiveOfficialDir = String(officialPackDir || settings?.official_knowledge_pack_dir || process.env.PANGEA_VERIFY_OFFICIAL_KNOWLEDGE_PACK || '').trim()

  if (effectivePackDir) registerProtectedKnowledgePackRoot(effectivePackDir)
  if (effectiveOfficialDir) registerProtectedKnowledgePackRoot(effectiveOfficialDir)

  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.buildBatchKnowledgeContext) {
    if (!effectivePackDir && !effectiveOfficialDir && (!Array.isArray(presetProfiles) || presetProfiles.length === 0)) {
      return { packDir: '', officialPackDir: '', context: null, warning: '' }
    }
    const fallbackPresets = Array.isArray(presetProfiles) && presetProfiles.length > 0
      ? presetProfiles.map(p => ({ ...p, source: 'builtin' }))
      : []
    return {
      packDir: effectivePackDir,
      officialPackDir: effectiveOfficialDir,
      context: fallbackPresets.length ? {
        read_only_batch_policy: '只读消费内置 domain_presets 先验交互规范。',
        cards: [],
        domain_presets: fallbackPresets,
        code_cli_hints: [],
      } : null,
      warning: (effectivePackDir || effectiveOfficialDir) ? '未检测到独立 pangea-verify 引擎模块，本次核验已跳过 Knowledge Pack 只读检索' : '',
    }
  }
  try {
    const topology = environmentToVerifyTopology(environment)
    const environmentHints = environment && typeof environment === 'object'
      ? {
          name: environment.name || '',
          notes: environment.notes || '',
          service_topology: environment.service_topology || '',
          stimulus_playbook: environment.stimulus_playbook || '',
        }
      : null
    const context = await loaded.mod.buildBatchKnowledgeContext({
      packDir: effectivePackDir,
      officialPackDir: effectiveOfficialDir,
      targets,
      topology,
      environmentHints,
      instructions,
      presetProfiles,
      detectedTools,
    })
    return { packDir: effectivePackDir, officialPackDir: effectiveOfficialDir, context, warning: '' }
  } catch (error) {
    return {
      packDir: effectivePackDir,
      officialPackDir: effectiveOfficialDir,
      context: null,
      warning: `读取 Knowledge Pack（${effectivePackDir || effectiveOfficialDir}）失败：${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export async function recordLiveVerificationCardFeedback({
  dataRoot = '',
  packDir = '',
  sessionId = '',
  feedback = [],
  moduleRoot = '',
} = {}) {
  let effectivePackDir = String(packDir || '').trim()
  if (!effectivePackDir && dataRoot) {
    effectivePackDir = (await readVerifySettings(dataRoot)).knowledge_pack_dir
  }
  if (!effectivePackDir || !Array.isArray(feedback) || feedback.length === 0) return []
  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.KnowledgePack) return []
  const pack = new loaded.mod.KnowledgePack(effectivePackDir)
  const recorded = []
  for (const item of feedback) {
    if (!item?.card_id || !item?.error_summary) continue
    try {
      const entry = await pack.recordFeedback({
        cardId: String(item.card_id),
        sessionId: String(sessionId || ''),
        commandId: String(item.command_id || ''),
        errorSummary: String(item.error_summary),
        firmwareHint: String(item.firmware_hint || ''),
        allowExternalCard: true,
      })
      recorded.push(entry)
    } catch {}
  }
  return recorded
}

export function buildTrainerBootstrapPrompt({
  cliPath,
  skillPath,
  packDir,
  officialPackDir = '',
  storePath,
  dataRoot,
  environments = [],
  handoffSummary = '',
}) {
  const envSummary = environments.length
    ? environments.map(e => `- ${e.id}（${e.name}）：${[e.host?.ip ? `host=${e.host.ip}` : '', e.array?.ip ? `array=${e.array.ip}` : ''].filter(Boolean).join(', ')}`).join('\n')
    : '（当前尚未配置直连环境，你可以直接让用户提供自动化 Topo 文件与遗留 Python 代码路径，编写 topo-adapter 导入）'

  return [
    '你现在进入「PANGEA 真机知识专家驯化会话」（本会话与源码分析会话物理隔离）。请先阅读双态专家作业流文档并严格遵守其中全部防呆铁律：',
    `- 专家 Skill 文档：${posixPath(skillPath)}`,
    `- 内置受控引擎 CLI：node "${posixPath(cliPath)}"`,
    `- 本地个人知识包（可写层）：${posixPath(packDir)}（所有写入必须走 kp-draft / kp-promote / kp-attest / kp-save-manual / kp-save-adapter / index-cli，严禁直接手改 JSON）`,
    ...(officialPackDir && officialPackDir !== packDir
      ? [`- 官方只读知识包（内网 Git 仓，严禁直接写入）：${posixPath(officialPackDir)}`]
      : []),
    `- 加密拓扑库路径：${posixPath(storePath)}`,
    `- 会话证据落盘目录：${posixPath(dataRoot)}`,
    '',
    '已自动同步的实验室环境列表：',
    envSummary,
    ...(handoffSummary ? ['', '【上轮会话交接摘要（请直接接着未完成项继续，勿重复已完成的步骤）】：', handoffSummary] : []),
    '',
    '回复纪律（防上下文膨胀）：单次回合只推进 1~2 张卡片或手册，汇报结果务必精炼，不要把长日志全文贴进回复。',
    '请先简短问候测试工程师，汇报当前知识包概况（调用 `kp-catalog` 与 `kp-lint`），并询问本轮要做什么：',
    '1. 离线蒸馏被测源码 / 遗留 Python 自动化脚本，沉淀 `setup.*` 自动建拆业务卡与 `manuals` 防坑规范；',
    '2. 在测试环境上按指定业务卡槽实测草稿卡，验证执行与逆序清理后盖戳转正为 `verified`；',
    '3. 巡检处理跑批失配反馈（mismatch_count > 0）或整理本地新增知识提交到官方 Git 仓。',
  ].join('\n')
}

export async function resolveVerifyLayerConflict({ dataRoot, cardId, choice, moduleRoot = '' } = {}) {
  const settings = await readVerifySettings(dataRoot)
  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.resolveLayerConflict) {
    throw new Error('当前 pangea-verify 引擎不支持双层冲突解决')
  }
  return loaded.mod.resolveLayerConflict({
    officialDir: settings.official_knowledge_pack_dir,
    localDir: settings.knowledge_pack_dir,
    cardId,
    choice,
  })
}

export async function exportVerifyLocalBundle({ dataRoot, moduleRoot = '' } = {}) {
  const settings = await readVerifySettings(dataRoot)
  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.exportLocalContributionBundle) {
    throw new Error('当前 pangea-verify 引擎不支持导出本地贡献包')
  }
  return loaded.mod.exportLocalContributionBundle({
    localDir: settings.knowledge_pack_dir,
    officialDir: settings.official_knowledge_pack_dir,
  })
}

export async function extractCardFromLiveVerification({
  dataRoot,
  record,
  transcriptEntries = [],
  transcriptPath = '',
  environment = null,
  cardMeta = {},
  promote = true,
  moduleRoot = '',
} = {}) {
  const settings = await readVerifySettings(dataRoot)
  const localDir = settings.knowledge_pack_dir || defaultKnowledgePackDir(dataRoot)
  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.extractCardDraftFromTranscript || !loaded?.mod?.KnowledgePack) {
    throw new Error('当前 pangea-verify 引擎不支持从核验记录提炼能力卡')
  }
  const verdicts = record?.confirmed_verdicts?.length ? record.confirmed_verdicts : (record?.draft_verdicts || [])
  const evidenceIds = [...new Set(verdicts.flatMap(v => Array.isArray(v?.evidence_command_ids) ? v.evidence_command_ids : []))]
  const topology = environment ? environmentToVerifyTopology(environment) : null
  const primaryTarget = record?.targets?.[0] || null
  const slug = String(cardMeta.id || '').trim()
    || `stimulus.${String(record?.id || 'lv').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 36)}`
  const extracted = loaded.mod.extractCardDraftFromTranscript({
    transcriptEntries,
    evidenceCommandIds: evidenceIds,
    registeredCleanups: record?.registered_cleanups || [],
    topology,
    cardMeta: {
      id: slug,
      title: String(cardMeta.title || '').trim() || `真机实测 · ${primaryTarget?.title || record?.name || record?.id}`,
      domain: String(cardMeta.domain || '').trim() || 'general',
      intent: String(cardMeta.intent || '').trim() || record?.instructions || primaryTarget?.trigger || '由真机核验成功记录自动参数化提炼',
      source_modules: Array.isArray(cardMeta.source_modules) ? cardMeta.source_modules : [],
      notes: `提炼自真机核验任务 ${record?.id || ''}`,
    },
  })

  const pack = new loaded.mod.KnowledgePack(localDir)
  const draft = await pack.saveDraft(extracted.card, { topology })
  let finalCard = draft
  let promoted = false
  let promoteError = ''
  if (promote && transcriptPath && extracted.command_ids.length > 0) {
    try {
      finalCard = await pack.promoteCard({
        cardId: draft.id,
        transcriptPath,
        commandIds: extracted.command_ids,
        topology,
      })
      promoted = true
    } catch (err) {
      promoteError = err instanceof Error ? err.message : String(err)
    }
  }
  return {
    card: finalCard,
    promoted,
    ...(promoteError ? { promote_warning: promoteError } : {}),
    pack_dir: localDir,
  }
}

export async function getPangeaVerifyBridgeStatus({ dataRoot = '', packDir = '', moduleRoot = '' } = {}) {
  const settings = dataRoot
    ? await readVerifySettings(dataRoot)
    : {
        knowledge_pack_dir: String(packDir || process.env.PANGEA_VERIFY_KNOWLEDGE_PACK || '').trim(),
        official_knowledge_pack_dir: String(process.env.PANGEA_VERIFY_OFFICIAL_KNOWLEDGE_PACK || '').trim(),
        official_git_url: '',
        official_git_branch: '',
        custom: false,
      }
  const effectivePackDir = String(packDir || settings.knowledge_pack_dir || '').trim()
  const effectiveOfficialDir = String(settings.official_knowledge_pack_dir || '').trim()
  if (effectivePackDir) registerProtectedKnowledgePackRoot(effectivePackDir)
  if (effectiveOfficialDir) registerProtectedKnowledgePackRoot(effectiveOfficialDir)

  const loaded = await loadPangeaVerify({ moduleRoot })
  const available = Boolean(loaded?.mod)
  const cliPath = loaded?.root && !loaded.root.startsWith('package:')
    ? path.join(loaded.root, 'bin', 'cli.mjs')
    : 'pangea-verify'
  const skillPath = loaded?.root && !loaded.root.startsWith('package:')
    ? path.join(loaded.root, 'skills', 'live-test-expert', 'SKILL.md')
    : ''

  let verifiedCount = 0
  let attestedCount = 0
  let draftCount = 0
  let mismatchCount = 0
  let officialCardCount = 0
  let localCardCount = 0
  let conflicts = []
  let lintOk = true
  let lintErrors = []
  let catalogCorrupted = false
  let statusError = ''
  const officialGit = effectiveOfficialDir ? await inspectGitRepoStatus(effectiveOfficialDir) : null

  if (available && (effectivePackDir || effectiveOfficialDir) && loaded.mod.KnowledgePack) {
    try {
      let catalogExists = false
      if (effectivePackDir) {
        const catalogPath = path.join(effectivePackDir, 'catalog.json')
        try {
          const rawCatalog = await readFile(catalogPath, 'utf8')
          catalogExists = true
          const parsed = JSON.parse(rawCatalog)
          if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cards)) {
            throw new Error('catalog.json 缺少合法的 cards 数组')
          }
        } catch (catalogErr) {
          if (catalogErr?.code !== 'ENOENT') {
            catalogCorrupted = true
            lintOk = false
            statusError = `知识包索引 catalog.json 损坏：${catalogErr instanceof Error ? catalogErr.message : String(catalogErr)}`
            lintErrors = [statusError]
          }
        }
      }
      if (!catalogCorrupted) {
        if (typeof loaded.mod.mergeKnowledgeLayers === 'function') {
          const merged = await loaded.mod.mergeKnowledgeLayers({
            officialDir: effectiveOfficialDir,
            localDir: effectivePackDir,
            includeDrafts: true,
          })
          const cards = merged.cards || []
          verifiedCount = cards.filter(c => c.status === 'verified').length
          attestedCount = cards.filter(c => c.status === 'human_attested').length
          draftCount = cards.filter(c => c.status === 'draft').length
          mismatchCount = cards.reduce((sum, c) => sum + (Number(c.mismatch_count) || 0), 0)
          officialCardCount = cards.filter(c => c.layer === 'official').length
          localCardCount = cards.filter(c => c.layer === 'local' || c.layer === 'local_override').length
          conflicts = merged.conflicts || []
        } else if (effectivePackDir) {
          const pack = new loaded.mod.KnowledgePack(effectivePackDir)
          const catalog = await pack.readCatalog({ includeDrafts: true })
          const cards = Array.isArray(catalog?.cards) ? catalog.cards : []
          verifiedCount = cards.filter(c => c.status === 'verified').length
          attestedCount = cards.filter(c => c.status === 'human_attested').length
          draftCount = cards.filter(c => c.status === 'draft').length
          mismatchCount = cards.reduce((sum, c) => sum + (Number(c.mismatch_count) || 0), 0)
        }
        if (effectivePackDir) {
          const pack = new loaded.mod.KnowledgePack(effectivePackDir)
          if (typeof pack.lint === 'function') {
            const lint = await pack.lint()
            lintOk = Boolean(lint.ok)
            lintErrors = Array.isArray(lint.errors) ? lint.errors.slice(0, 10) : []
          }
        }
      } else if (catalogExists) {
        verifiedCount = 0
      }
    } catch (err) {
      catalogCorrupted = true
      lintOk = false
      statusError = `知识包状态检查失败（catalog.json）：${err instanceof Error ? err.message : String(err)}`
      lintErrors = [statusError]
    }
  }

  return {
    available,
    engine_root: loaded?.root || '',
    cli_path: cliPath,
    skill_path: skillPath,
    pack_dir: effectivePackDir,
    default_knowledge_pack_dir: effectivePackDir,
    official_pack_dir: effectiveOfficialDir,
    official_git_url: settings.official_git_url || officialGit?.remote_url || '',
    official_git_branch: settings.official_git_branch || officialGit?.branch || '',
    official_git: officialGit,
    official_mounted: Boolean(effectiveOfficialDir && existsSync(effectiveOfficialDir)),
    official_card_count: officialCardCount,
    local_card_count: localCardCount,
    conflicts,
    custom_pack_dir: Boolean(settings.custom),
    verified_card_count: available && (effectivePackDir || effectiveOfficialDir) && !catalogCorrupted ? (verifiedCount + attestedCount) : null,
    verified_count: verifiedCount,
    attested_count: attestedCount,
    draft_count: draftCount,
    mismatch_count: mismatchCount,
    lint_ok: lintOk,
    lint_errors: lintErrors,
    catalog_corrupted: catalogCorrupted,
    ...(statusError ? { error: statusError } : {}),
    mcp_command_hint: available
      ? `node "${posixPath(cliPath)}" mcp --pack "${posixPath(effectivePackDir || '<knowledge-pack路径>')}" --data-root "${posixPath(dataRoot || '<运行时目录>')}"`
      : '',
  }
}
