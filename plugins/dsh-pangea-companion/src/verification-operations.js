// Common safe vocabulary for pending requests and completed device receipts.
const programs = new Set([
  'diagsh', 'diagnose_usr', 'anytest', 'iscsiadm', 'multipath', 'blockdev', 'nvme', 'lsblk', 'lsscsi',
  'mount', 'umount', 'findmnt', 'df', 'du', 'ip', 'ping', 'ss', 'ethtool', 'hostname',
  'uname', 'ls', 'cat', 'tail', 'head', 'stat', 'grep', 'find', 'dmesg', 'journalctl',
  'iostat', 'systemctl', 'pidof', 'ps', 'pgrep', 'sha256sum', 'fio', 'dd',
])
export const checks = new Map([
  ['iostat', '查看设备 I/O 统计'], ['nvme list-subsys', '检查 NVMe 路径'], ['anytest sysshowport', '读取阵列物理端口'],
  ['multipath -ll', '检查多路径状态'], ['blockdev --getsize64', '读取卷容量'],
  ['lsblk', '读取块设备列表'], ['lsscsi', '列出 SCSI 设备'], ['nvme list', '列出 NVMe 设备'],
  ['iscsiadm -m session', '查看 iSCSI 会话'], ['findmnt', '查看挂载点'], ['df', '检查磁盘空间'],
  ['ip link show', '查看网络接口状态'], ['ip addr show', '查看网络地址'], ['ip route show', '查看路由表'],
  ['anytest show port', '检查阵列端口'], ['ps', '查看进程列表'], ['pgrep', '查找目标进程'],
  ['pidof', '查询进程标识'], ['sha256sum', '计算文件摘要'], ['stat', '查看文件状态'],
  ['anytest', '调用阵列管理工具'], ['diagsh', '调用阵列诊断工具'], ['diagnose_usr', '调用阵列诊断工具'],
])

export function knownCommand(command) {
  if (typeof command !== 'string') return
  const words = command.trim().replace(/^\/(?:usr\/)?s?bin\//, '').split(/\s+/, 4)
  // An additional session flag can change a query into a logout.
  if (words[0] === 'iscsiadm' && words.length > 3) return 'iscsiadm'
  for (let length = Math.min(3, words.length); length; length--) {
    const prefix = words.slice(0, length).join(' ')
    if (checks.has(prefix)) return prefix
  }
  if (programs.has(words[0])) return words[0]
}

// Use phase and fixed signatures from the host's own verification scripts.
// The scripts themselves can contain sensitive environment data.
export function receiptOperation({ phase, kind, command }) {
  if (['post_check', 'cleanup'].includes(phase) && typeof command === 'string' && command.startsWith('echo PANGEA_NETWORK_CHECK;')) return '复查组网端口'
  if (phase === 'post_check') return '复查阵列进程'
  if (phase === 'preflight' && typeof command === 'string') {
    if (command.startsWith('echo PANGEA_PREFLIGHT_OK;')) return '检查连接与网络配置'
    if (command.startsWith('pidof ')) return '检查阵列目标进程'
    if (command.startsWith('_m=')) return '定位阵列目标程序'
    if (command.startsWith('grep -aFq -- ') || command.startsWith('for m in ')) return '检查打桩标记'
    if (command.startsWith('sha256sum -- ')) return '核对程序摘要'
  }
  if (phase === 'cleanup') {
    if (kind === 'bg-read') return '读取后台任务最终回显'
    if (kind === 'http') return '执行 HTTP 恢复操作'
    if (knownCommand(command) === 'umount') return '卸载文件系统'
    return '执行已登记的恢复操作'
  }
  return ''
}

// Describe only checks present in the generated script. These are not separate
// receipts and do not imply that a conditional command returned successfully.
export function probeSummary(command) {
  if (typeof command !== 'string' || !command.startsWith('echo PANGEA_PREFLIGHT_OK;')) return ''
  const parts = [
    'SSH 连通性', command.includes('ip -o route') && '路由',
    command.includes('ip -o addr') && 'IP 地址', command.includes('ip -br link') && '网卡状态',
    command.includes('NIC_HW:') && '槽位映射', command.includes('anytest show port') && '阵列端口',
    command.includes('anytest sysshowport') && '物理链路', command.includes('PROC:') && '进程',
    command.includes('TOOL_PATH:') && '工具路径',
  ]
  return parts.filter(Boolean).join('、')
}
