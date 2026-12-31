// Common safe vocabulary for pending requests and completed device receipts.
const programs = new Set([
  'diagsh', 'diagnose_usr', 'anytest', 'iscsiadm', 'multipath', 'blockdev', 'nvme', 'lsblk', 'lsscsi',
  'mount', 'umount', 'findmnt', 'df', 'du', 'ip', 'ping', 'ping6', 'ss', 'ethtool', 'hinicadm', 'hinicadm3',
  'hostname', 'uname', 'ls', 'cat', 'tail', 'head', 'stat', 'grep', 'egrep', 'fgrep', 'rg', 'find',
  'dmesg', 'journalctl', 'iostat', 'systemctl', 'pidof', 'ps', 'pgrep', 'sha256sum', 'fio', 'dd',
  'iperf', 'iperf3', 'netperf', 'tc', 'iptables', 'ip6tables', 'nft', 'kill', 'pkill', 'killall',
  'ifup', 'ifdown', 'ifconfig', 'nmcli', 'sysctl', 'lspci', 'lscpu', 'lsmod', 'free', 'uptime',
  'vmstat', 'sar', 'readlink', 'test', 'rm', 'mkdir', 'touch', 'echo', 'printf',
])

export const OPERATION_CATEGORIES = Object.freeze([
  { key: 'preflight', label: '环境预检', tone: 'preflight' },
  { key: 'observe', label: '状态观测', tone: 'observe' },
  { key: 'fault', label: '故障注入', tone: 'fault' },
  { key: 'business', label: '业务操作', tone: 'business' },
  { key: 'cleanup', label: '清理恢复', tone: 'cleanup' },
  { key: 'other', label: '其他操作', tone: 'other' },
])

export const CATEGORY_LABELS = Object.freeze(
  Object.fromEntries(OPERATION_CATEGORIES.map(item => [item.key, item.label])),
)

export const checks = new Map([
  ['iostat', '查看设备 I/O 统计'], ['nvme list-subsys', '检查 NVMe 路径'], ['anytest sysshowport', '读取阵列物理端口'],
  ['multipath -ll', '检查多路径状态'], ['blockdev --getsize64', '读取卷容量'],
  ['lsblk', '读取块设备列表'], ['lsscsi', '列出 SCSI 设备'], ['nvme list', '列出 NVMe 设备'],
  ['iscsiadm -m session', '查看 iSCSI 会话'], ['findmnt', '查看挂载点'], ['df', '检查磁盘空间'],
  ['du', '统计目录空间'], ['ip link show', '查看网络接口状态'], ['ip addr show', '查看网络地址'],
  ['ip route show', '查看路由表'], ['ip -o route', '查看路由表'], ['ip -o addr', '查看网络地址'],
  ['ip -br link', '查看网络接口状态'], ['anytest show port', '检查阵列端口'], ['ps', '查看进程列表'],
  ['pgrep', '查找目标进程'], ['pidof', '查询进程标识'], ['sha256sum', '计算文件摘要'],
  ['stat', '查看文件状态'], ['dmesg', '查看内核日志'], ['journalctl', '查看系统日志'],
  ['ss', '查看网络连接状态'], ['ping', '测试网络连通性'], ['ping6', '测试网络连通性'],
  ['hinicadm3', '检查智能网卡状态'], ['hinicadm', '检查智能网卡状态'], ['ethtool', '查看网口状态参数'],
  ['hostname', '查看主机名'], ['uname', '查看系统内核信息'], ['uptime', '查看系统运行时间'],
  ['free', '查看内存占用'], ['lscpu', '查看处理器信息'], ['lspci', '查看 PCI 设备'],
  ['lsmod', '查看内核模块'], ['vmstat', '查看系统性能统计'], ['sar', '查看系统性能统计'],
  ['cat', '读取文件内容'], ['tail', '查看日志尾部'], ['head', '查看文件头部'],
  ['grep', '检索文本或日志'], ['egrep', '检索文本或日志'], ['fgrep', '检索文本或日志'],
  ['rg', '检索文本或日志'], ['ls', '列出目录内容'], ['find', '查找目标文件'],
  ['readlink', '解析符号链接'], ['anytest', '调用阵列管理工具'],
  ['diagsh', '调用阵列诊断工具'], ['diagnose_usr', '调用阵列诊断工具'],
])

const safeTokenRe = /^[A-Za-z][A-Za-z0-9_.-]{0,31}$/
const sensitiveTokenRe = /pass(?:word|phrase|wd)|token|secret|key|auth|cred|cookie|private|sshpass/i
const shellBuiltins = new Set(['cd', 'export', 'set', 'unset', 'true', 'false', 'sleep', 'echo', 'printf', 'test', '['])

function stripCommandWrapper(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw.replace(/\\\r?\n/g, ' ').trim()
  // Skip leading comment lines in multiline scripts.
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
  text = lines[0] || ''
  // Skip leading `cd ... && ` or `export ... && ` setup clauses.
  for (let i = 0; i < 3; i++) {
    const next = /^(?:cd|export|umask|ulimit)\b[^;&|\n]*(?:&&|;)\s*(.+)$/.exec(text)
    if (!next) break
    text = next[1].trim()
  }
  // Strip harmless execution wrappers (sudo, timeout, env KEY=VAL, nice, stdbuf).
  for (let i = 0; i < 4; i++) {
    const prev = text
    text = text
      .replace(/^sudo(?:\s+-[A-Za-z]+(?:\s+\S+)?)*\s+/, '')
      .replace(/^timeout(?:\s+--?[A-Za-z-]+(?:=\S+)?|\s+\d+[smhd]?)+\s+/, '')
      .replace(/^env(?:\s+[A-Za-z_][A-Za-z0-9_]*=\S*)*\s+/, '')
      .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '')
      .replace(/^(?:nice|ionice|stdbuf)(?:\s+-[A-Za-z0-9]+(?:\s+\S+)?)+\s+/, '')
      .trim()
    if (text === prev) break
  }
  return text
}

function normalizeProgramName(token) {
  if (typeof token !== 'string' || !token) return ''
  const bare = token.replace(/^['"]|['"]$/g, '').split('/').pop() || ''
  if (!safeTokenRe.test(bare) || sensitiveTokenRe.test(bare)) return ''
  return bare
}

export function safeProgramLabel(command) {
  const cleaned = stripCommandWrapper(command)
  if (!cleaned) return ''
  const segments = cleaned.split(/\|(?!=)/).map(seg => seg.trim()).filter(Boolean)
  const names = []
  for (const seg of segments) {
    const first = seg.split(/\s+/, 1)[0]
    const name = normalizeProgramName(first)
    if (name && !shellBuiltins.has(name) && !names.includes(name)) names.push(name)
    if (names.length >= 2) break
  }
  if (!names.length) {
    const fallback = normalizeProgramName(cleaned.split(/\s+/, 1)[0])
    return fallback && !shellBuiltins.has(fallback) ? fallback : ''
  }
  return names.join(' → ')
}

export function knownCommand(command) {
  if (typeof command !== 'string') return
  const cleaned = stripCommandWrapper(command)
  if (!cleaned) return
  const words = cleaned.replace(/^\/(?:usr\/|OSM\/|opt\/)?s?bin\//, '').split(/\s+/, 4)
  // An additional session flag can change a query into a logout.
  if (words[0] === 'iscsiadm' && words.length > 3) return 'iscsiadm'
  for (let length = Math.min(3, words.length); length; length--) {
    const prefix = words.slice(0, length).join(' ')
    if (checks.has(prefix)) return prefix
  }
  const base = normalizeProgramName(words[0])
  if (programs.has(base)) return base
}

const faultNetworkRe = /(?:^|[;&|\n]\s*)(?:sudo\s+)?(?:ip\s+(?:-[0-9A-Za-z]+\s+)*(?:link|l)\s+set\b[^\n;&|]*\bdown\b|ifdown\b|ifconfig\s+\S+[^\n;&|]*\bdown\b|nmcli\s+(?:dev|device)\s+(?:disconnect|down)\b|ethtool\s+(?:-[rsRLGK]|--reset|--change|--set-channels|--set-ring|--features|--offload)\b|tc\s+(?:qdisc|filter|class)\s+(?:add|change|replace)\b|(?:\bip6?tables|nft)\b[^\n;&|]*\b(?:DROP|REJECT|drop|reject)\b)/i
const faultProcessRe = /(?:^|[;&|\n]\s*)(?:sudo\s+)?(?:kill|pkill|killall)\b|(?:^|[;&|\n]\s*)(?:sudo\s+)?systemctl\s+(?:stop|restart|kill)\b/i
const faultStubRe = /(?:\/dev\/shm\/|\bpangea_(?:inj|fault|stub)\b|\b(?:inject|fault_inject|enable_stub|set_fault)\b)/i
const cleanupNetUpRe = /(?:^|[;&|\n]\s*)(?:sudo\s+)?(?:ip\s+(?:-[0-9A-Za-z]+\s+)*(?:link|l)\s+set\b[^\n;&|]*\bup\b|ifup\b|ifconfig\s+\S+[^\n;&|]*\bup\b|tc\s+(?:qdisc|filter|class)\s+del\b|(?:\bip6?tables|nft)\b[^\n;&|]*(?:\s-D\b|\bdelete\b|\bflush\b))/i
const cleanupResourceRe = /(?:^|[;&|\n]\s*)(?:sudo\s+)?(?:umount\b|nvme\s+disconnect(?:-all)?\b|iscsiadm\b[^\n;&|]*(?:\s-u\b|--logout\b)|rm\b[^\n;&|]*\bpangea_lv_)/i
const businessActionRe = /(?:^|[;&|\n]\s*)(?:sudo\s+)?(?:fio\b|dd\b[^\n;&|]*\bof=|iperf3?\b|netperf\b|mount\b|nvme\s+(?:connect(?:-all)?|discover)\b|iscsiadm\b[^\n;&|]*(?:\s-l\b|--login\b|\bdiscovery\b)|mkfs(?:\.[a-z0-9_]+)?\b)/i
const readonlyTools = new Set([
  'iostat', 'nvme', 'multipath', 'blockdev', 'lsblk', 'lsscsi', 'findmnt', 'df', 'du',
  'ps', 'pgrep', 'pidof', 'sha256sum', 'stat', 'dmesg', 'journalctl', 'ss', 'ping', 'ping6',
  'hostname', 'uname', 'uptime', 'free', 'lscpu', 'lspci', 'lsmod', 'vmstat', 'sar',
  'cat', 'tail', 'head', 'grep', 'egrep', 'fgrep', 'rg', 'ls', 'find', 'readlink', 'test',
  'ethtool', 'hinicadm', 'hinicadm3',
])

function matchesPointSnippet(command, snippets) {
  if (!command || !snippets?.length) return false
  return snippets.some(snippet => snippet && command.includes(snippet))
}

function specificAction(command, entry) {
  if (!command) return ''
  if (faultNetworkRe.test(command)) {
    if (/\btc\s+(?:qdisc|filter|class)\b/i.test(command)) return '注入网络损伤规则'
    if (/\b(?:ip6?tables|nft)\b/i.test(command)) return '配置网络丢包拦截'
    if (/\bethtool\b/i.test(command)) return '重置或修改网口参数'
    return '断开网口链路'
  }
  if (faultProcessRe.test(command)) {
    if (/\bsystemctl\b/i.test(command)) return '停止或重启目标服务'
    return '终止目标进程'
  }
  if (cleanupNetUpRe.test(command)) {
    if (/\btc\s+(?:qdisc|filter|class)\b/i.test(command)) return '清除网络损伤规则'
    if (/\b(?:ip6?tables|nft)\b/i.test(command)) return '清理网络拦截规则'
    return '恢复网口链路'
  }
  if (cleanupResourceRe.test(command)) {
    if (/\bumount\b/i.test(command)) return '卸载文件系统'
    if (/\bnvme\b/i.test(command)) return '断开 NVMe 连接'
    if (/\biscsiadm\b/i.test(command)) return '登出 iSCSI 会话'
    return '清理临时测试对象'
  }
  if (/\bfio\b/.test(command)) return '执行 FIO 读写压测'
  if (/\bdd\b[^\n;&|]*\bof=/.test(command)) return '执行块设备读写'
  if (/\b(?:iperf3?|netperf)\b/.test(command)) return '发起网络打流测试'
  if (/(?:^|[;&|\n]\s*)(?:sudo\s+)?mount\b/.test(command)) return '挂载文件系统'
  if (/\bnvme\s+connect/.test(command)) return '建立 NVMe 连接'
  if (/\biscsiadm\b[^\n;&|]*(?:\s-l\b|--login\b)/.test(command)) return '登录 iSCSI 会话'
  if (/\bdiagsh\b/.test(command)) {
    if (command.includes('*21')) return '阵列 FRU / 卡件诊断操作'
    if (command.includes('*12')) return '阵列业务进程诊断操作'
    return '调用阵列诊断工具'
  }
  if (entry?.kind === 'http') {
    const method = String(entry.method || '').toUpperCase()
    return !method || method === 'GET' || method === 'HEAD' ? '查询 HTTP 接口状态' : `发起 HTTP ${method} 请求`
  }
  return ''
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

// Deterministic 5+1 test-intent classification. Unknown armed commands stay
// honestly in "other" rather than guessing business vs. fault semantics.
export function classifyOperation(entry = {}, context = null) {
  const phase = entry.phase
  const kind = entry.kind
  const rawCommand = typeof entry.command === 'string' ? entry.command : ''
  const cleaned = stripCommandWrapper(rawCommand)
  const known = knownCommand(rawCommand)
  const fixedOp = receiptOperation(entry)
  const isReadonlyGate = entry.gate_phase === 'probe_readonly'

  // 1. Explicit lifecycle phases
  if (phase === 'preflight') {
    return { category: 'preflight', message: fixedOp || checks.get(known) || '执行环境预检' }
  }
  if (phase === 'cleanup' || phase === 'post_check' || entry.source_phase === 'cleanup') {
    return { category: 'cleanup', message: fixedOp || specificAction(cleaned, entry) || '执行环境恢复' }
  }
  if (phase === 'observe') {
    const prog = safeProgramLabel(rawCommand)
    return { category: 'observe', message: checks.get(known) || (prog ? `观测 · ${prog}` : '执行故障后观测') }
  }

  // 2. Task-bound fault injection point commands & evidence bindings
  if (context) {
    if (entry.command_id && context.cleanupIds?.has(entry.command_id)) {
      return { category: 'cleanup', message: fixedOp || specificAction(cleaned, entry) || '执行环境恢复' }
    }
    if (matchesPointSnippet(rawCommand, context.pointDisable)) {
      return { category: 'cleanup', message: '关闭并撤除故障桩点' }
    }
    if (matchesPointSnippet(rawCommand, context.pointEnable)) {
      return { category: 'fault', message: '启用故障注入桩点' }
    }
    if (matchesPointSnippet(rawCommand, context.pointObserve)) {
      return { category: 'observe', message: '核查桩点命中与状态' }
    }
    if (entry.command_id && context.hitIds?.has(entry.command_id)) {
      return { category: 'observe', message: checks.get(known) || '核查桩点命中证据' }
    }
  }

  // 3. Explicit HTTP & background / interactive kinds
  if (kind === 'bg-read') return { category: 'observe', message: '获取后台结果' }
  if (kind === 'bg-stop') return { category: 'cleanup', message: '停止后台任务' }
  if (kind === 'bg-start') {
    const action = specificAction(cleaned, entry)
    return { category: 'business', message: action || '启动后台业务任务' }
  }
  if (kind === 'interactive') {
    return { category: isReadonlyGate ? 'observe' : 'business', message: '交互式设备操作' }
  }
  if (kind === 'http') {
    const method = String(entry.method || '').toUpperCase()
    const readonly = isReadonlyGate || !method || method === 'GET' || method === 'HEAD'
    return { category: readonly ? 'observe' : 'business', message: specificAction(cleaned, entry) || 'HTTP 请求' }
  }

  // 4. Deterministic command intent patterns
  const action = specificAction(cleaned, entry)
  if (!isReadonlyGate && (faultNetworkRe.test(cleaned) || faultProcessRe.test(cleaned) ||
      (context?.mode === 'fault_injection' && faultStubRe.test(cleaned)))) {
    return { category: 'fault', message: action || '执行故障注入操作' }
  }
  if (!isReadonlyGate && (cleanupNetUpRe.test(cleaned) || cleanupResourceRe.test(cleaned))) {
    return { category: 'cleanup', message: action || '清理并恢复环境' }
  }
  if (entry.command_id && context?.businessIds?.has(entry.command_id)) {
    const prog = safeProgramLabel(rawCommand)
    return { category: 'business', message: action || checks.get(known) || (prog ? `业务 · ${prog}` : '执行业务验证') }
  }
  if (!isReadonlyGate && businessActionRe.test(cleaned)) {
    return { category: 'business', message: action || '执行业务操作' }
  }

  // 5. Readonly gate or known readonly inspection command
  const firstProg = known ? known.split(' ')[0] : ''
  if (isReadonlyGate || checks.has(known) || readonlyTools.has(firstProg)) {
    const prog = safeProgramLabel(rawCommand)
    return {
      category: 'observe',
      message: checks.get(known) || action || (prog ? `查看 · ${prog}` : '查看设备状态'),
    }
  }

  // 6. Honest fallback for unknown armed private CLIs / custom scripts
  const prog = safeProgramLabel(rawCommand)
  return {
    category: 'other',
    message: action || (prog ? `运行 ${prog}` : '执行自定义操作'),
  }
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
