import { resolveDeviceKeyPath } from './desktop-user.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_VENDOR_ROOT = path.resolve(THIS_DIR, '..', 'vendor', 'pangea-verify')
const DEFAULT_SIBLING_ROOT = path.resolve(THIS_DIR, '..', '..', '..', '..', 'pangea-verify')

let cachedModule = null
let cachedRoot = ''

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

export const DEFAULT_STORAGE_DOMAIN_PRESETS = Object.freeze([
  {
    id: 'array-pgd-anytest',
    title: 'pgd 交互与 anytest 单行发送规范',
    always_on: true,
    trigger_tools: ['pgd', 'anytest'],
    summary: 'pgd 的查询和操作均可通过 anytest 非交互发送，直接使用已登录的阵列环境。',
    conventions: [
      '直接敲 pgd 会进入 ">" 交互命令行，严禁在无标准输入的情况下通过 exec 裸跑 pgd 导致超时挂起。',
      '使用 array_command 的 pgd 路由，传入 pgd 子命令，自动封装 anytest。使用 CLI 时按 anytest <pgd子命令> 发送。',
      '若环境无 anytest 或必须多步交互，改用受控网关 interactive PTY，等待 ">" 提示符发送命令并在收尾发送退出指令。',
    ],
    examples: [
      'anytest show port',
    ],
  },
  {
    id: 'array-diagnose-usr-diagsh',
    title: 'diagnose_usr 业务命令与 diagsh 进程选择（*21 devm / *12 appdata）',
    always_on: true,
    trigger_tools: ['diagnose_usr', 'diagsh'],
    summary: 'diagnose_usr 包含业务、查询及操作命令。直接通过 diagsh 非交互执行，无需切用户或加载环境变量。',
    conventions: [
      '直接敲 diagnose_usr 会进入 ">" 交互命令行，严禁无输入裸跑 exec 导致卡死在 ">" 提示符。',
      '使用 array_command 传入子命令。--attach 指定进程代号，与系统 PID 无关，其他进程按资料指定 process_id。',
      '--attach=*21 对应 devm 进程，用于卡件、控制器等 FRU 的查询与操作。',
      '--attach=*12 对应 appdata 进程，NAS、NTT、XNET、NOF 业务一般使用此进程，以当前版本的资料为准。',
    ],
    examples: [
      "diagsh '--attach=*21' --cmd='<FRU子命令>'",
      "diagsh '--attach=*12' --cmd='<业务子命令>'",
    ],
  },
  {
    id: 'smartnic-hinicadm-tools',
    title: '板卡/智能网卡诊断工具规范（ethtool / hinicadm3 / hinicadm）',
    always_on: true,
    trigger_tools: ['hinicadm3', 'hinicadm', 'ethtool'],
    summary: '除常规 Linux ethtool 外，智能网卡按芯片代际分别使用 hinicadm3（1823 卡）或 hinicadm（1822 卡）。',
    conventions: [
      '若 preflight.snapshots[target].tool_paths 已含目标工具则复用。其余按卡型和资料选择，避免试错或刷 --help。',
      '1823 卡件使用 hinicadm3 开头命令；1822 卡件使用 hinicadm 开头命令；常规标准网口使用 ethtool。',
      '涉及修改网口/卡件状态的变更操作前，须先调用 register-cleanup 解锁 ARMED，且严禁触碰管理网口。',
    ],
    examples: [
      'hinicadm3 info',
      'hinicadm info',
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
        ...(h.auth?.keyPath ? { key_path: resolveDeviceKeyPath(h.auth.keyPath) } : {}),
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
    const arrayProbeTools = [...new Set(['pgd', 'anytest', 'diagnose', 'diagnose_usr', 'diagsh', 'hinicadm3', 'hinicadm', ...(ep.probe_tools || [])])]
    nodes.array = {
      id: 'array',
      role: 'controller',
      ssh: {
        ip: a.host || ep.ip || '',
        port: a.port ?? ep.port ?? 22,
        username: a.user || ep.username || '',
        auth_kind: ep.auth_kind === 'key' ? 'key' : 'password',
        ...(a.auth?.password ? { password: a.auth.password } : {}),
        ...(a.auth?.keyPath ? { key_path: resolveDeviceKeyPath(a.auth.keyPath) } : {}),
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
    // Preserve the selected target namespace when handing it to the engine.
    // The verification engine accepts only letters, digits, dots, dashes and underscores.
    id: environment.network?.id ? 'network-' + environment.network.id
      : environment.device_selection && environment.id ? environment.id.replace(':', '-') : environment.id || 'env-bridged',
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
