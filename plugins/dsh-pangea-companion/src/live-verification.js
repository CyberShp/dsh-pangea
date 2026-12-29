import { localBuildPackage, sameBuildPackage } from './live-build-package.js'
import { manualBurn, packageProgress, packageVerification, withBurnPackage } from './live-burn.js'
import { OutputArchive } from './execution/output-archive.js'
import { createServer } from 'node:http'
import { BlockList, isIP } from 'node:net'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { appendFile, chmod, mkdir, open, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { writeTaskStoreFile } from './task-store.js'
import { mapRecords, newestFirst, WorkspaceSummaries } from './workspace-summaries.js'
import { casePointIds, hasPositiveHitCount, recoveryProblem } from './verification-evidence.js'
import { validateExclusion } from './live-verification-evidence.js'
import { buildVerificationPrompt, gatewayCliHelp, CLI_PATH } from './live-execution-prompt.js'
import { isVerificationSelection, resolveVerificationNetwork } from './execution/verification-networks.js'
import { endpointAlias } from './execution/environment.js'
import { parseController, parsePorts } from './execution/dorado-output.js'
import { normalizeNicName, normalizeSnapIp, isIgnoredIp, normalizeControllerId, parseArrayPortLine, arrayNetdevCommand, arrayNicInventory } from './execution/array-nics.js'
import { networkScope, compareNetwork } from './live-network-check.js'
import { ARRAY_MCP_BIN, checkDangerousCommand } from './execution/ssh.js'
import { arrayBlockReason, followArrayReceipts } from './live-array-state.js'
import { buildExecutionInput, buildRiskExecutionInput } from './live-execution-input.js'
import { createBusinessEngine, hostReadGrants } from './live-business-engine.js'
import { bindTeamGuide, teamGuideProvider, MAX_TEAM_GUIDES } from './live-team-guide.js'
import { getSkillLibrary } from './live-skill-library.js'
import { callGateway, showCaseProgress } from './live-verification-cli.mjs'
import { parseCaseBatch, prepareCaseInput } from './live-case-parser.js'
import { planCase } from './live-case-plan.js'
import { executionClock, executionWait } from './live-execution-metrics.js'
import { savedCaseReport } from './verification-output-reader.js'
import { closeJournal, loadJournal, studySummary, caseReport, withCaseRecovery } from './live-case-journal.js'
import { LiveActivity } from './live-activity.js'
import { probeSummary } from './verification-operations.js'
import {
  buildKnowledgeContextForLiveVerification,
  environmentToVerifyTopology,
  loadPangeaVerify,
  readVerifySettings,
  recordLiveVerificationCardFeedback,
} from './pangea-verify-bridge.js'
import { liveSkillMaterials } from './live-skill-materials.js'
import { prepareLiveSkills, publishLiveSkills } from './live-skill-learning.js'
import { buildLiveSkillContext, saveLiveSkillLearning } from './live-skill-context.js'
import {
  LIVE_VERDICT_VALUES,
  collectJsonCandidates,
  readResultJson,
  salvageResultFromTurnText,
  validateVerificationResult,
} from './live-verification-result.js'

export { createLiveVerificationRunner, createLiveSkillLearner } from './live-execution-acp.js'
export {
  buildVerificationPrompt,
  LIVE_VERDICT_VALUES,
  collectJsonCandidates,
  hasPositiveHitCount,
  readResultJson,
  salvageResultFromTurnText,
  validateVerificationResult,
}

const VERIFY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const ACTIVE_STATUSES = new Set(['preflight', 'running'])
const EXECUTION_STAGES = new Set(['preflight', 'preparing', 'running', 'cleanup'])
const MAX_TRANSCRIPT_FIELD = 16000

export const LIVE_VERDICT_LABELS = Object.freeze({
  confirmed: '风险实锤',
  excluded: '实测排除',
  not_triggered: '桩未命中',
  blocked: '环境阻断',
})

export const LIVE_STATUS_LABELS = Object.freeze({
  preflight: 'Stage-0 在位预检中',
  running: '真机核验执行中',
  completed: '核验完成待确认',
  confirmed: '已确认归档',
  blocked: '环境阻断',
  failed: '执行失败',
  cancelled: '已停止',
  interrupted: '已中断',
  unreadable: '记录不可读',
})

const serviceError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode })
const shellSingleQuote = text => `'${String(text ?? '').replace(/'/g, "'\\''")}'`

// Business addresses are per-task input. Never merge them into SSH endpoints,
// resource allowlists, or verified observations.
function taskHints(value) {
  if (value == null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw serviceError('本次核验条件必须是对象')
  const hints = {}
  for (const key of ['array_model', 'firmware_version', 'deployment', 'controller', 'array_port', 'array_ip', 'host_ip', 'host_nic', 'resources', 'notes']) {
    if (!Object.hasOwn(value, key)) continue
    if (typeof value[key] !== 'string') throw serviceError('核验条件必须填写文本')
    const field = value[key].trim()
    if (!field) continue
    const multiline = key === 'resources' || key === 'notes'
    if (field.length > (multiline ? 1000 : 128) || field.includes('\0') || (!multiline && /[\r\n]/.test(field))) {
      throw serviceError('请检查核验条件的长度和换行')
    }
    if (key.endsWith('_ip') && (!isIP(field) || field.includes('%'))) throw serviceError('业务 IP 请填写单个 IPv4 或 IPv6 地址')
    if (key === 'deployment' && !['集中式', '分布式'].includes(field)) throw serviceError('请检查部署形态')
    hints[key] = field
  }
  return hints
}

// Selection is a launch constraint, never a model hint or a saved environment field.
function caseGuides(value) {
  if (!value) return null
  const legacy = Object.hasOwn(value, 'team_article_id') || Object.hasOwn(value, 'team_digest')
  const multiple = Object.hasOwn(value, 'team_guides')
  if (!legacy && !multiple) return null
  if (legacy && multiple) throw serviceError('不能同时指定单篇和多篇团队指南')
  const entries = multiple ? value.team_guides : [{articleId:value.team_article_id, digest:value.team_digest}]
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_TEAM_GUIDES) {
    throw serviceError('请选择 1 至 ' + MAX_TEAM_GUIDES + ' 篇团队指南')
  }
  const seen = new Set()
  return entries.map(item => {
    const { articleId, digest } = item || {}
    if (typeof articleId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(articleId) ||
        typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw serviceError('请选择有效的团队指南和版本')
    if (seen.has(articleId) || seen.has(digest)) throw serviceError('不能重复选择同一篇团队指南')
    seen.add(articleId)
    seen.add(digest)
    return { articleId, digest }
  })
}

function sameGuides(pins, requested) {
  return pins?.length === requested.length && requested.every((guide, i) =>
    pins[i]?.articleId === guide.articleId && pins[i]?.digest === guide.digest)
}

const ARRAY_BUILTINS = new Set(['anytest', 'pgd', 'diagsh', 'diagnose_usr'])
const OS_DAEMON_NOISE = new Set([
  'systemd', 'init', 'kthreadd', 'sshd', 'sh', 'bash', 'dash', 'zsh', 'ksh', 'csh',
  'ps', 'awk', 'gawk', 'mawk', 'head', 'sed', 'grep', 'sleep', 'cat', 'tr', 'cut',
  'dbus-daemon', 'dbus-broker', 'rsyslogd', 'syslogd', 'klogd', 'cron', 'crond', 'atd',
  'agetty', 'mingetty', 'getty', 'login', 'sudo', 'su', 'udevd', 'auditd', 'kauditd',
  'polkitd', 'chronyd', 'ntpd', 'irqbalance', 'networkmanager', 'wpa_supplicant', 'dhclient',
  'lvmetad', 'dmeventd', 'gssproxy', 'rpcbind', 'tuned', 'multipathd', 'containerd',
  'containerd-shim', 'dockerd', 'sshd-session',
])

const NETWORK_ISOLATION_POLICY = 'host_ip / array_ip 仅为 SSH 管控通道（与 protected.mgmt_*、boot_disks 同属物理禁区），严禁跑业务流量、建链挂载、覆写系统盘或注入网卡故障。业务测试优先使用 preflight.snapshots 中的 resolved_ports（卡槽位自动映射）与 available_data_nics / available_data_ips：默认非管理口开放模式（enforce_in_use_lock=false）下所有非管理网口/IP 均可直接用于测试；仅当开启 strict_isolation 或显式配置了白名单（enforce_in_use_lock=true）时锁死未列入白名单的在用网口/IP。'

export function buildPidLookupCommand(processName) {
  const quoted = shellSingleQuote(String(processName ?? '').trim())
  return `pidof ${quoted} 2>/dev/null || pgrep -x ${quoted} 2>/dev/null`
}

export function buildStage0ProbeCommand({
  extraTools = [], probeArrayPorts = false, probeDoradoLinks = false,
  probeProcesses = false, probeHardware = false, networkOnly = false,
} = {}) {
  // The gateway supplies the array tools' search path on every exec.
  // Only look up extra tools explicitly requested by the environment.
  const tools = [...new Set((Array.isArray(extraTools) ? extraTools : [])
    .map(t => String(t || '').trim())
    .filter(t => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(t) && !ARRAY_BUILTINS.has(t)))]
  const toolProbe = tools.length
    ? `for t in ${tools.join(' ')}; do _tp=$(command -v "$t" 2>/dev/null || true); if [ -n "$_tp" ]; then printf 'TOOL_PATH:%s=%s\\n' "$t" "$_tp"; fi; done`
    : ''

  const nicHwProbe = [
    'for _np in /sys/class/net/*; do [ -e "$_np" ] || continue; _nif=${_np##*/}; [ "$_nif" = lo ] && continue',
    'for _lower in "$_np"/lower_*; do [ -e "$_lower" ] && printf \'LOWER:%s %s\\n\' "$_nif" "${_lower##*/lower_}"; done',
    ...(probeHardware ? [
      '_dp=$(readlink -f "$_np/device" 2>/dev/null || true); _bdf=""',
      'case "$_dp" in */[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]:*) _bdf=${_dp##*/} ;; esac',
      '_dvp=""; [ -r "$_np/dev_port" ] && read -r _dvp < "$_np/dev_port" 2>/dev/null || true',
      '_slot=""; if [ -n "$_bdf" ]; then _bp=${_bdf%.*}; for _sf in /sys/bus/pci/slots/*/address; do [ -r "$_sf" ] || continue; read -r _sa < "$_sf" 2>/dev/null || continue; case "$_bp" in "$_sa"*) _sd=${_sf%/address}; _slot=${_sd##*/}; break ;; esac; done; fi',
      '[ -n "$_bdf$_slot$_dvp" ] && printf \'NIC_HW:%s bdf=%s slot=%s dev_port=%s\\n\' "$_nif" "$_bdf" "$_slot" "$_dvp"',
    ] : []),
    'done 2>/dev/null || true',
  ].join('; ')

  const procProbe = 'ps -eo pid=,comm=,args= 2>/dev/null | awk \'$3 !~ /^\\[/ { print "PROC:" $1 " " $2 }\' 2>/dev/null | head -n 80 2>/dev/null || true'
  const arrayPortProbe = probeArrayPorts
    ? `(if command -v timeout >/dev/null 2>&1; then timeout 3 anytest show port; else anytest show port; fi) 2>&1 | awk '/CTE|IOM|[.]P[0-9]|[A-D][0-9]+-[0-9]+|[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+/ { print "ARRAY_PORT:" $0; next } NR <= 3 { print "PORT_STATUS:" $0 }' | head -n 64`
    : ''

  return [
    networkOnly ? 'echo PANGEA_NETWORK_CHECK' : 'echo PANGEA_PREFLIGHT_OK',
    "printf '%s\\n' '---PANGEA_SNAP_BEGIN---'",
    ...(networkOnly ? [] : [
      'printf \'SSH_CONN:%s\\n\' "${SSH_CONNECTION:-}"',
      'if [ -n "${SSH_CONNECTION:-}" ]; then ip -o route get "${SSH_CONNECTION%% *}" 2>/dev/null | awk \'{for(i=1;i<NF;i++) if($i=="dev") print "SSH_DEV:" $(i+1)}\'; fi',
      '(ip -o route show default 2>/dev/null || true) | while IFS= read -r l; do if [ -n "$l" ]; then printf \'DEF_DEV:%s\\n\' "$l"; fi; done',
    ]),
    '(ip -o addr show 2>/dev/null && echo PANGEA_ADDR_OK) | while IFS= read -r l; do if [ -n "$l" ]; then printf \'ADDR:%s\\n\' "$l"; fi; done',
    '(ip -br link show 2>/dev/null || ip -o link show 2>/dev/null || true) | while IFS= read -r l; do if [ -n "$l" ]; then printf \'LINK:%s\\n\' "$l"; fi; done',
    ...(networkOnly ? [] : [nicHwProbe]),
    ...(probeProcesses ? [procProbe] : []),
    ...(toolProbe ? [toolProbe] : []),
    ...(arrayPortProbe ? [arrayPortProbe] : []),
    ...(probeDoradoLinks ? [
      // Both readings must belong to the current SSH session. A floating
      // management address is not proof of the controller that answered.
      `head -n 16 /proc/osp/bsp 2>/dev/null | grep -i 'slot[[:space:]]*id' | sed 's/^/DORADO_OWNER:/'`,
      `(${arrayNetdevCommand}) 2>/dev/null | sed 's/^/DORADO_NET:/'`,
      `(if command -v timeout >/dev/null 2>&1; then timeout 4 anytest sysshowport; else anytest sysshowport; fi || echo PANGEA_PORT_READ_FAILED) 2>/dev/null | sed 's/^/DORADO:/'`,
    ] : []),
    "printf '%s\\n' '---PANGEA_SNAP_END---'",
  ].join('; ')
}

function inferNicSlotPort(nic, { bdf = '', slot = '', devPort = '' } = {}) {
  let outSlot = String(slot || '').trim().replace(/^0+(\d)/, '$1')
  let outPort = ''
  const devPortTrim = String(devPort ?? '').trim()
  if (/^\d+$/.test(devPortTrim) && Number(devPortTrim) > 0) {
    outPort = String(Number(devPortTrim))
  }
  const ensMatch = /^ens(\d+)(?:f(\d+))?(?:np(\d+))?(?:d(\d+))?$/i.exec(nic)
  if (ensMatch) {
    if (!outSlot) outSlot = String(Number(ensMatch[1]))
    if (!outPort) {
      const pCandidate = ensMatch[3] ?? ensMatch[4] ?? ensMatch[2]
      if (pCandidate !== undefined) outPort = String(Number(pCandidate))
    }
  } else {
    const enpMatch = /^enp\d+s\d+(?:f(\d+))?(?:np(\d+))?(?:d(\d+))?$/i.exec(nic)
    if (enpMatch && !outPort) {
      const pCandidate = enpMatch[2] ?? enpMatch[3] ?? enpMatch[1]
      if (pCandidate !== undefined) outPort = String(Number(pCandidate))
    }
  }
  if (!outPort && bdf) {
    const fnMatch = /\.(\d+)$/.exec(bdf)
    if (fnMatch) outPort = String(Number(fnMatch[1]))
  }
  if (!outPort && devPortTrim === '0') {
    outPort = '0'
  }
  return { slot: outSlot, port: outPort }
}

function parseSlotExpressions(specsOrText) {
  const rawItems = Array.isArray(specsOrText) ? specsOrText : [specsOrText]
  const parsed = []
  const seenKey = new Set()
  const pushSpec = spec => {
    const key = `${spec.controller}|${spec.slot}|${spec.port}|${spec.bdf || ''}|${spec.direct || ''}`
    if (seenKey.has(key)) return
    seenKey.add(key)
    parsed.push(spec)
  }

  for (const rawItem of rawItems) {
    const text = String(rawItem ?? '').trim()
    if (!text) continue

    // A bare letter before IOM is the controller, not decoration. Short
    // Slot-Port tokens are accepted as individual values or labelled fields,
    // never from arbitrary prose such as a build number or test case ID.
    const addPort = (raw, owner, board, index) => {
      const controller = normalizeControllerId(owner)
      const slot = String(Number(board))
      const port = String(Number(index))
      pushSpec({ raw, controller, slot, port, canonical: controller !== '' ? `CTE${controller}.IOM${slot}.P${port}` : `IOM${slot}.P${port}` })
    }
    const qualified = /(?<![\w.])(?:(?:(?:CTE|CT|ENG|CTRL_?|CONTROLLER_?|SP)([0-9A-D])|([A-D]))\s*[./_-]\s*)?(?:IOM|SLOT|MOD|HBA)(\d+)\s*[./_-]\s*(?:P|PORT)(\d+)\b(?!\.\w)/gi
    for (const m of text.matchAll(qualified)) addPort(m[0], m[1] || m[2], m[3], m[4])
    const compact = /(?:^(?=[A-D]\d+-\d+$)|\bslot[-_ ]?port\s*[:=：]?\s*|端口\s*[:=：]?\s*)([A-D])(\d{1,3})-(\d{1,3})(?=$|[\s,;|，。])/gi
    for (const m of text.matchAll(compact)) addPort(m[1] + m[2] + '-' + m[3], m[1], m[2], m[3])

    const cnRe = /(?:([0-9A-Da-d])\s*控|控制器\s*([0-9A-Da-d]))?\s*(?:第?\s*(\d+)\s*(?:号)?(?:卡?槽位?|接口卡|板卡|IOM)|(?:卡?槽位?|接口卡|IOM)\s*(\d+))\s*[,，\s]*(?:第?\s*(\d+)\s*(?:号)?(?:端?口|网口|口|P)|(?:端?口|网口|P)\s*(\d+))((?:\s*(?:和|、|\/|,|，|及|与)\s*(?:第?\s*\d+\s*(?:号)?(?:端?口|网口|口|P)?|(?:端?口|网口|P)\s*\d+))*)/gi
    for (const m of text.matchAll(cnRe)) {
      const ctrl = normalizeControllerId(m[1] ?? m[2] ?? '')
      const slot = String(Number(m[3] ?? m[4]))
      const firstPort = String(Number(m[5] ?? m[6]))
      const ports = [firstPort]
      const tail = m[7] || ''
      for (const pm of tail.matchAll(/(\d+)/g)) {
        const p = String(Number(pm[1]))
        if (!ports.includes(p)) ports.push(p)
      }
      for (const port of ports) {
        pushSpec({
          raw: m[0].trim(),
          controller: ctrl,
          slot,
          port,
          canonical: ctrl !== '' ? `CTE${ctrl}.IOM${slot}.P${port}` : `IOM${slot}.P${port}`,
        })
      }
    }

    for (const m of text.matchAll(/\b(?:(?:ctrl|controller|c)\s*([0-9a-d])\s*[,/_-]?\s*)?(?:slot|card|s)\s*(\d+)\s*[,/_-]?\s*(?:port|p)\s*(\d+)\b/gi)) {
      const ctrl = m[1] !== undefined ? normalizeControllerId(m[1]) : ''
      const slot = String(Number(m[2]))
      const port = String(Number(m[3]))
      pushSpec({
        raw: m[0],
        controller: ctrl,
        slot,
        port,
        canonical: ctrl !== '' ? `CTE${ctrl}.IOM${slot}.P${port}` : `IOM${slot}.P${port}`,
      })
    }

    for (const m of text.matchAll(/\b(?:[0-9a-f]{4}:)?([0-9a-f]{2}:[0-9a-f]{2}\.[0-7])\b/gi)) {
      pushSpec({ raw: m[0], controller: '', slot: '', port: '', bdf: m[1].toLowerCase(), canonical: m[0].toLowerCase() })
    }

    if (Array.isArray(specsOrText) && /^[A-Za-z0-9._:-]{2,32}$/.test(text)) {
      pushSpec({ raw: text, controller: '', slot: '', port: '', direct: text.toLowerCase(), canonical: text })
    }
  }
  return parsed
}

export function resolvePortSlotSpecs(specsOrText, portMap = []) {
  const specs = parseSlotExpressions(specsOrText)
  const entries = Array.isArray(portMap) ? portMap : []
  const matchedEntries = []
  const matchedNics = new Set()
  const matchedIps = new Set()

  for (const spec of specs) {
    for (const entry of entries) {
      let hit = false
      if (spec.direct) {
        const d = spec.direct
        if (
          String(entry.id || '').toLowerCase() === d
          || String(entry.nic || '').toLowerCase() === d
          || String(entry.logical_port || '').toLowerCase() === d
        ) {
          hit = true
        }
      } else if (spec.bdf && entry.bdf) {
        if (String(entry.bdf).toLowerCase().endsWith(spec.bdf)) hit = true
      } else if (spec.slot !== '' && spec.port !== '') {
        const slotMatches = String(entry.slot ?? '') === spec.slot
        const portMatches = String(entry.port ?? '') === spec.port
        const entryCtrl = String(entry.controller ?? '')
        const ctrlMatches = !spec.controller || normalizeControllerId(entryCtrl) === spec.controller
        if (slotMatches && portMatches && ctrlMatches) hit = true
      }
      if (hit) {
        if (!matchedEntries.includes(entry)) matchedEntries.push(entry)
        if (entry.nic) matchedNics.add(entry.nic)
        if (entry.logical_port) matchedNics.add(entry.logical_port)
        for (const ip of entry.ips || []) matchedIps.add(ip)
      }
    }
  }

  return {
    specs,
    matched_ports: matchedEntries,
    nics: [...matchedNics],
    ips: [...matchedIps],
  }
}

export function parseStage0Snapshot(stdout, {
  sshIp = '',
  configuredMgmtIps = [],
  configuredMgmtNics = [],
  dataIps = [],
  dataNics = [],
  portSlots = [],
  slotHintText = '',
  requestedPort = '',
  strictIsolation = false,
} = {}) {
  const text = String(stdout ?? '')
  const beginIdx = text.indexOf('---PANGEA_SNAP_BEGIN---')
  if (beginIdx < 0) return null
  const afterBegin = text.slice(beginIdx + '---PANGEA_SNAP_BEGIN---'.length)
  const endIdx = afterBegin.indexOf('---PANGEA_SNAP_END---')
  const block = endIdx >= 0 ? afterBegin.slice(0, endIdx) : afterBegin

  let sshConnIp = ''
  const sshNics = new Set()
  const lowerLinks = new Map()
  const defDevs = new Set()
  const nicIps = new Map()
  const allNics = new Set()
  const linkStates = {}
  const availableTools = []
  const seenTools = new Set()
  const toolPaths = {}
  const extraCliTools = {}
  const nicHwByNic = new Map()
  const arrayPorts = []
  const dorado = []
  const owners = [], netdevs = []
  let addressesRead = false
  const daemonPidsByName = new Map()

  const addNic = nic => {
    const n = normalizeNicName(nic)
    if (!n || n === 'lo') return ''
    allNics.add(n)
    if (!nicIps.has(n)) nicIps.set(n, new Set())
    return n
  }
  const parseDefDevLine = payload => {
    const s = payload.trim()
    if (!s) return
    const devMatch = /\bdev\s+([A-Za-z0-9._:@-]+)/.exec(s)
    if (devMatch) {
      const n = addNic(devMatch[1])
      if (n) defDevs.add(n)
    } else if (/^[A-Za-z0-9._:@-]+$/.test(s)) {
      const n = addNic(s)
      if (n) defDevs.add(n)
    }
  }
  const parseAddrLine = payload => {
    const s = payload.trim()
    if (!s) return
    const m = /^(?:\d+:\s+)?([A-Za-z0-9._:@-]+)\s+inet6?\s+([^\s/]+)(?:\/\d+)?/.exec(s)
    if (!m) return
    const n = addNic(m[1])
    if (!n) return
    const ip = normalizeSnapIp(m[2])
    if (!isIgnoredIp(ip)) nicIps.get(n).add(ip)
  }
  const parseLinkLine = payload => {
    const s = payload.trim()
    if (!s) return
    const oMatch = /^\d+:\s+([A-Za-z0-9._:@-]+):\s+.*?\bstate\s+(\S+)/.exec(s)
    if (oMatch) {
      const n = addNic(oMatch[1])
      if (n) linkStates[n] = oMatch[2].toUpperCase()
      return
    }
    const brMatch = /^([A-Za-z0-9._:@-]+)\s+([A-Za-z0-9_-]+)/.exec(s)
    if (brMatch) {
      const n = addNic(brMatch[1])
      if (n) linkStates[n] = brMatch[2].toUpperCase()
    }
  }
  const parseToolsLine = payload => {
    for (const tok of payload.split(/[\s,]+/).map(v => v.trim()).filter(Boolean)) {
      if (!seenTools.has(tok)) {
        seenTools.add(tok)
        availableTools.push(tok)
      }
    }
  }

  let currentSection = ''
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('SSH_CONN:')) {
      currentSection = ''
      const parts = line.slice('SSH_CONN:'.length).trim().split(/\s+/)
      if (parts.length >= 3) {
        const candidate = normalizeSnapIp(parts[2])
        if (!isIgnoredIp(candidate)) sshConnIp = candidate
      }
    } else if (line.startsWith('SSH_DEV:')) {
      currentSection = ''
      const nic = addNic(line.slice('SSH_DEV:'.length))
      if (nic) sshNics.add(nic)
    } else if (line.startsWith('LOWER:')) {
      currentSection = ''
      const [upper, lower] = line.slice('LOWER:'.length).trim().split(/\s+/).map(normalizeNicName)
      if (upper && lower) {
        if (!lowerLinks.has(upper)) lowerLinks.set(upper, new Set())
        lowerLinks.get(upper).add(lower)
      }
    } else if (line.startsWith('DEF_DEV:') || line.startsWith('DEF_ROUTE:')) {
      const rest = line.slice(line.indexOf(':') + 1)
      currentSection = rest.trim() ? '' : 'DEF_DEV'
      if (rest.trim()) parseDefDevLine(rest)
    } else if (line === 'ADDR:PANGEA_ADDR_OK') {
      currentSection = ''
      addressesRead = true
    } else if (line.startsWith('DORADO_OWNER:')) {
      currentSection = ''
      owners.push(line.slice('DORADO_OWNER:'.length))
    } else if (line.startsWith('DORADO_NET:')) {
      currentSection = ''
      netdevs.push(line.slice('DORADO_NET:'.length))
    } else if (line.startsWith('DORADO:')) {
      currentSection = ''
      dorado.push(line.slice('DORADO:'.length))
    } else if (line.startsWith('ADDR:')) {
      const rest = line.slice('ADDR:'.length)
      currentSection = rest.trim() ? '' : 'ADDR'
      if (rest.trim()) parseAddrLine(rest)
    } else if (line.startsWith('LINK:')) {
      const rest = line.slice('LINK:'.length)
      currentSection = rest.trim() ? '' : 'LINK'
      if (rest.trim()) parseLinkLine(rest)
    } else if (line.startsWith('NIC_HW:')) {
      currentSection = ''
      const body = line.slice('NIC_HW:'.length).trim()
      const sp = body.indexOf(' ')
      const n = addNic(sp === -1 ? body : body.slice(0, sp))
      if (n) {
        const rest = sp === -1 ? '' : body.slice(sp + 1)
        const bdf = /\bbdf=([^\s]*)/.exec(rest)?.[1] || ''
        const slot = /\bslot=([^\s]*)/.exec(rest)?.[1] || ''
        const devPort = /\bdev_port=([^\s]*)/.exec(rest)?.[1] || ''
        nicHwByNic.set(n, { bdf, slot, devPort })
      }
    } else if (line.startsWith('ARRAY_PORT:')) {
      currentSection = ''
      netdevs.push(line.slice('ARRAY_PORT:'.length))
      const parsedPort = parseArrayPortLine(line.slice('ARRAY_PORT:'.length))
      if (parsedPort) arrayPorts.push(parsedPort)
    } else if (line.startsWith('PROC:')) {
      currentSection = ''
      const m = /^(\d+)\s+(\S+)/.exec(line.slice('PROC:'.length).trim())
      if (m) {
        const [, pid, rawComm] = m
        const comm = rawComm.replace(/^.*\//, '').trim()
        const lower = comm.toLowerCase()
        if (comm && !OS_DAEMON_NOISE.has(lower) && !lower.startsWith('systemd-') && !lower.startsWith('kworker')) {
          if (!daemonPidsByName.has(comm)) daemonPidsByName.set(comm, [])
          const list = daemonPidsByName.get(comm)
          if (!list.includes(pid)) list.push(pid)
        }
      }
    } else if (line.startsWith('TOOL_PATH:')) {
      currentSection = ''
      const eq = line.indexOf('=', 'TOOL_PATH:'.length)
      if (eq > 'TOOL_PATH:'.length) {
        const tName = line.slice('TOOL_PATH:'.length, eq).trim()
        const tPath = line.slice(eq + 1).trim()
        if (tName && tPath) {
          toolPaths[tName] = tPath
          if (!seenTools.has(tName)) {
            seenTools.add(tName)
            availableTools.push(tName)
          }
        }
      }
    } else if (line.startsWith('EXTRA_CLI:')) {
      currentSection = ''
      const eq = line.indexOf('=', 'EXTRA_CLI:'.length)
      if (eq > 'EXTRA_CLI:'.length) {
        const tName = line.slice('EXTRA_CLI:'.length, eq).trim()
        const tPath = line.slice(eq + 1).trim()
        if (tName && tPath && !toolPaths[tName]) extraCliTools[tName] = tPath
      }
    } else if (line.startsWith('TOOLS:')) {
      const rest = line.slice('TOOLS:'.length)
      currentSection = rest.trim() ? '' : 'TOOLS'
      if (rest.trim()) parseToolsLine(rest)
    } else if (currentSection === 'DEF_DEV') {
      parseDefDevLine(line)
    } else if (currentSection === 'ADDR') {
      parseAddrLine(line)
    } else if (currentSection === 'LINK') {
      parseLinkLine(line)
    } else if (currentSection === 'TOOLS') {
      parseToolsLine(line)
    }
  }

  // Keep observations separate from the resource map. A selected cable
  // describes what to observe and never contributes to whitelisted NICs.
  let doradoLinks, doradoNics
  if (dorado.length && !dorado.includes('PANGEA_PORT_READ_FAILED')) {
    try {
      const ports = parsePorts(dorado.join('\n'))
      doradoLinks = Object.fromEntries(ports.map(p => [p.slotPort, p.linkStatus]))
      // Keep a missing mapping distinguishable from a link-only slot. A
      // remote controller may use precisely the same kernel device name.
      doradoNics = Object.fromEntries(ports.filter(p => p.nicCandidate).map(p => [p.slotPort, null]))
      const owner = parseController(owners.join('\n'))
      if (!ports.incomplete && netdevs.includes('ARRAY_NETDEV_LIST')) {
        const { nics } = arrayNicInventory(owner, ports, netdevs.join('\n'))
        for (const [slot, nic] of nics) doradoNics[slot] = nic
      }
    } catch { /* No valid report means unknown, not a disconnected cable. */ }
  }
  const portMap = [...arrayPorts]
  for (const nic of allNics) {
    const hw = nicHwByNic.get(nic) || {}
    const { slot, port } = inferNicSlotPort(nic, hw)
    portMap.push({
      id: nic,
      kind: 'host_nic',
      nic,
      controller: '',
      slot,
      port,
      bdf: hw.bdf || '',
      state: linkStates[nic] || '',
      ips: [...(nicIps.get(nic) || [])],
    })
  }

  const cleanPortSlots = (Array.isArray(portSlots) ? portSlots : [])
    .map(s => String(s || '').trim())
    .filter(Boolean)
  const slotSources = [
    ...cleanPortSlots,
    ...(slotHintText ? [String(slotHintText)] : []),
  ]
  const slotResolution = slotSources.length > 0
    ? resolvePortSlotSpecs(slotSources, portMap)
    : { specs: [], matched_ports: [], nics: [], ips: [] }

  const mgmtIps = new Set()
  const mgmtNics = new Set(sshNics)
  const cleanSshIp = normalizeSnapIp(sshIp)
  if (!isIgnoredIp(cleanSshIp)) mgmtIps.add(cleanSshIp)
  if (sshConnIp) mgmtIps.add(sshConnIp)
  for (const ip of configuredMgmtIps || []) {
    const clean = normalizeSnapIp(ip)
    if (!isIgnoredIp(clean)) mgmtIps.add(clean)
  }

  const rawExplicitDataNics = (dataNics || []).map(normalizeNicName).filter(n => n && n !== 'lo')
  const rawExplicitDataIps = (dataIps || []).map(normalizeSnapIp).filter(ip => !isIgnoredIp(ip))
  const combinedDataNics = new Set([
    ...rawExplicitDataNics,
    ...slotResolution.nics.map(normalizeNicName).filter(n => n && n !== 'lo'),
  ])
  for (const nic of configuredMgmtNics || []) {
    const n = normalizeNicName(nic)
    if (n && n !== 'lo') mgmtNics.add(n)
  }
  for (const n of defDevs) {
    if (!combinedDataNics.has(n)) mgmtNics.add(n)
  }

  for (const [nic, ips] of nicIps.entries()) {
    for (const ip of ips) {
      if (mgmtIps.has(ip)) mgmtNics.add(nic)
    }
  }
  // Protect the SSH path through stacked interfaces (e.g. VLAN -> bond -> port).
  // Set iteration visits newly discovered lower links exactly once.
  for (const nic of mgmtNics) {
    for (const lower of lowerLinks.get(nic) || []) mgmtNics.add(lower)
    for (const ip of nicIps.get(nic) || []) {
      mgmtIps.add(ip)
    }
  }
  for (const port of arrayPorts) {
    if (mgmtNics.has(port.nic) || mgmtNics.has(port.logical_port) || port.ips?.some(ip => mgmtIps.has(ip))) {
      mgmtNics.add(port.nic)
      mgmtNics.add(port.logical_port)
      for (const ip of port.ips || []) mgmtIps.add(ip)
    }
  }

  const whitelistedDataNics = new Set(
    [...combinedDataNics].filter(n => n && n !== 'lo' && !mgmtNics.has(n)),
  )
  const whitelistedDataIps = new Set(
    [
      ...rawExplicitDataIps,
      ...slotResolution.ips.map(normalizeSnapIp).filter(ip => !isIgnoredIp(ip)),
    ].filter(ip => !mgmtIps.has(ip)),
  )

  for (const nic of whitelistedDataNics) {
    for (const ip of nicIps.get(nic) || []) {
      if (!mgmtIps.has(ip)) whitelistedDataIps.add(ip)
    }
  }
  for (const [nic, ips] of nicIps.entries()) {
    if (mgmtNics.has(nic) || whitelistedDataNics.has(nic) || ips.size === 0) continue
    if ([...ips].every(ip => whitelistedDataIps.has(ip))) {
      whitelistedDataNics.add(nic)
    }
  }

  const unlistedInUseNics = new Set()
  const unlistedInUseIps = new Set()
  const unconfiguredNics = new Set()

  for (const nic of allNics) {
    const ips = nicIps.get(nic) || new Set()
    for (const ip of ips) {
      if (!mgmtIps.has(ip) && !whitelistedDataIps.has(ip)) {
        unlistedInUseIps.add(ip)
      }
    }
    if (mgmtNics.has(nic) || whitelistedDataNics.has(nic)) continue
    if (ips.size > 0) unlistedInUseNics.add(nic)
    else unconfiguredNics.add(nic)
  }

  const hasExplicitWhitelist = rawExplicitDataNics.length > 0 || rawExplicitDataIps.length > 0 || cleanPortSlots.length > 0
  const enforceInUseLock = strictIsolation === true || hasExplicitWhitelist
  const nonMgmtPortMap = portMap.filter(entry => !mgmtNics.has(entry.nic))
  for (const [slot, nic] of Object.entries(doradoNics || {})) {
    if (!allNics.has(nic) || mgmtNics.has(nic)) doradoNics[slot] = null
  }
  const requested = requestedPort ? resolvePortSlotSpecs([requestedPort], portMap) : null
  const availableDataNics = enforceInUseLock
    ? [...new Set([...whitelistedDataNics, ...unconfiguredNics])]
    : [...new Set([
      ...whitelistedDataNics,
      ...unlistedInUseNics,
      ...unconfiguredNics,
      ...nonMgmtPortMap.filter(e => e.kind === 'array_port').map(e => e.logical_port || e.nic),
    ])]
  const availableDataIps = enforceInUseLock
    ? [...whitelistedDataIps]
    : [...new Set([
      ...whitelistedDataIps,
      ...unlistedInUseIps,
      ...nonMgmtPortMap.flatMap(e => (e.ips || []).filter(ip => !mgmtIps.has(ip))),
    ])]

  const discoveredDaemons = [...daemonPidsByName.entries()].map(([name, pids]) => ({ name, pids }))

  return {
    ...(sshConnIp ? { ssh_local_ip: sshConnIp } : {}),
    mgmt_nics: [...mgmtNics],
    mgmt_ips: [...mgmtIps],
    whitelisted_data_nics: [...whitelistedDataNics],
    whitelisted_data_ips: [...whitelistedDataIps],
    unlisted_in_use_nics: [...unlistedInUseNics],
    unlisted_in_use_ips: [...unlistedInUseIps],
    unconfigured_nics: [...unconfiguredNics],
    enforce_in_use_lock: enforceInUseLock,
    available_data_nics: availableDataNics,
    available_data_ips: availableDataIps,
    link_states: linkStates,
    available_tools: availableTools,
    ...(Object.keys(toolPaths).length > 0 ? { tool_paths: toolPaths } : {}),
    ...(Object.keys(extraCliTools).length > 0 ? { extra_cli_tools: extraCliTools } : {}),
    port_map: nonMgmtPortMap,
    ...(endIdx < 0 ? { partial_read: true } : {}),
    ...(addressesRead && endIdx >= 0 ? { addresses_read: true } : {}),
    ...(doradoLinks ? { dorado_links: doradoLinks } : {}),
    ...(doradoNics && Object.keys(doradoNics).length && { dorado_nics: doradoNics }),
    ...(requested?.nics.some(nic => mgmtNics.has(nic)) ? { requested_management_port: true } : {}),
    ...(slotResolution.specs.length > 0 ? {
      resolved_slot_specs: slotResolution.specs,
      resolved_ports: slotResolution.matched_ports.filter(entry => !mgmtNics.has(entry.nic)),
    } : {}),
    ...(discoveredDaemons.length > 0 ? { discovered_daemons: discoveredDaemons } : {}),
  }
}

const NIC_MUTATION_PATTERNS = [
  /(?:^|[;&|(\n]\s*)(?:sudo\s+)?ip\s+(?:-[0-9A-Za-z]+\s+)*(?:link|l)\s+set\s+(?:dev\s+)?([A-Za-z0-9._:@-]+)\s+[^\n;&|]*\b(?:down|up|mtu|master|nomaster)\b/gi,
  /(?:^|[;&|(\n]\s*)(?:sudo\s+)?ip\s+(?:-[0-9A-Za-z]+\s+)*(?:link|l)\s+set\s+[^\n;&|]*\b(?:down|up)\b[^\n;&|]*\bdev\s+([A-Za-z0-9._:@-]+)\b/gi,
  /(?:^|[;&|(\n]\s*)(?:sudo\s+)?ifconfig\s+([A-Za-z0-9._:@-]+)\s+(?:[^\n;&|]*\b(?:down|up|del|add|netmask|mtu)\b|[0-9a-fA-F:./]+)/gi,
  /(?:^|[;&|(\n]\s*)(?:sudo\s+)?(?:ifdown|ifup)\s+(?:-[A-Za-z0-9-]+\s+)*([A-Za-z0-9._:@-]+)\b/gi,
  /(?:^|[;&|(\n]\s*)(?:sudo\s+)?ip\s+(?:-[0-9A-Za-z]+\s+)*(?:addr|address|a|route|r)\s+(?:add|del|delete|change|replace|flush)\b[^\n;&|]*\bdev\s+([A-Za-z0-9._:@-]+)\b/gi,
  /(?:^|[;&|(\n]\s*)(?:sudo\s+)?nmcli\s+(?:dev|device|d)\s+(?:disconnect|down|modify|set|delete|reapply)\s+([A-Za-z0-9._:@-]+)\b/gi,
  // Keep in sync with pangea-verify. -S reads statistics, -s changes settings.
  /(?:^|[;&|(\n])\s*(?:sudo\s+)?ethtool\s+(?:-[rsRLGK]|--reset|--change|--negotiate|--set-channels|--set-ring|--features|--offload)\s+([A-Za-z0-9._:@-]+)\b/g,
  /(?:^|[;&|(\n]\s*)(?:sudo\s+)?tc\s+(?:-[0-9A-Za-z]+\s+)*(?:qdisc|filter|class)\s+(?:add|del|delete|change|replace)\b[^\n;&|]*\bdev\s+([A-Za-z0-9._:@-]+)\b/gi,
]

const IP_MUTATION_SEGMENT_RE = /(?:^|[\s(])(?:sudo\s+)?(?:ip\s+(?:-[0-9A-Za-z]+\s+)*(?:addr|address|a|route|r)\s+(?:add|del|delete|change|replace|flush)\b|ifconfig\b)/i
const DATA_PLANE_SEGMENT_RE = /(?:^|[\s(])(?:sudo\s+)?(?:nvme\s+(?:connect(?:-all)?|discover)\b|iscsiadm\b[^\n;&|]*(?:\bdiscovery\b|\s-[lLuU]\b|--login\b|--logout\b)|mount\b[^\n;&|]*(?:-t\s*(?:nfs4?|cifs|smb3?)\b|:\s*\/|\/\/)|iperf3?\b|netperf\b|hping3\b|ping\b[^\n]*?(?:\s-[A-Za-z]*f\b|\s-i\s*0(?:\.0+)?\b))/i

function containsExactIp(text, ip) {
  const clean = normalizeSnapIp(ip)
  if (!clean) return false
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (clean.includes(':')) {
    return new RegExp(`(?<![0-9A-Za-z_:])${escaped}(?![0-9A-Za-z_:])`, 'i').test(text)
  }
  return new RegExp(`(?<![0-9A-Za-z_.])${escaped}(?![0-9A-Za-z_.])`).test(text)
}

export function checkRuntimeNetworkIsolation(command, targetNode = null, allMgmtIps = []) {
  const activeLines = String(command ?? '')
    .replace(/\\\r?\n/g, ' ')
    .split(/\r?\n/)
    .filter(line => !line.trim().startsWith('#'))
  const normalizedCmd = activeLines.join('\n')
  if (!normalizedCmd.trim()) return { blocked: false, code: 'OK', reason: '' }

  const mgmtNics = new Set((targetNode?.protected?.mgmt_nics || []).map(normalizeNicName).filter(Boolean))
  const dataNics = new Set((targetNode?.test_resources?.data_nics || []).map(normalizeNicName).filter(Boolean))
  const inUseNics = new Set(
    (targetNode?.protected?.in_use_nics || [])
      .map(normalizeNicName)
      .filter(n => n && !mgmtNics.has(n) && !dataNics.has(n)),
  )

  const mgmtIps = new Set(
    [
      ...(targetNode?.protected?.mgmt_ips || []),
      ...(allMgmtIps || []),
      targetNode?.ssh?.ip || '',
      targetNode?.ip || '',
    ]
      .map(normalizeSnapIp)
      .filter(ip => !isIgnoredIp(ip)),
  )
  const dataIps = new Set(
    (targetNode?.test_resources?.data_ips || [])
      .map(normalizeSnapIp)
      .filter(ip => !isIgnoredIp(ip)),
  )
  const inUseIps = new Set(
    (targetNode?.protected?.in_use_ips || [])
      .map(normalizeSnapIp)
      .filter(ip => !isIgnoredIp(ip) && !mgmtIps.has(ip) && !dataIps.has(ip)),
  )

  for (const pattern of NIC_MUTATION_PATTERNS) {
    for (const match of normalizedCmd.matchAll(pattern)) {
      const nic = normalizeNicName(match[1])
      if (!nic) continue
      if (mgmtNics.has(nic)) {
        return {
          blocked: true,
          code: 'PROTECTED_MGMT_NIC',
          reason: `禁止修改、重置或闪断受保护的管理网口「${nic}」（管理通道物理禁区）`,
        }
      }
      if (inUseNics.has(nic)) {
        return {
          blocked: true,
          code: 'UNLISTED_IN_USE_NIC',
          reason: `禁止修改或闪断未列入 test_resources.data_nics 白名单的已有在用网口「${nic}」`,
        }
      }
    }
  }

  const segments = normalizedCmd
    .split(/\r?\n|[;&|]+/)
    .map(s => s.trim())
    .filter(s => s && !s.startsWith('#'))

  for (const seg of segments) {
    if (IP_MUTATION_SEGMENT_RE.test(seg)) {
      for (const ip of mgmtIps) {
        if (containsExactIp(seg, ip)) {
          return {
            blocked: true,
            code: 'PROTECTED_MGMT_IP',
            reason: `禁止删除或修改受保护的管理面 IP「${ip}」`,
          }
        }
      }
      for (const ip of inUseIps) {
        if (containsExactIp(seg, ip)) {
          return {
            blocked: true,
            code: 'UNLISTED_IN_USE_IP',
            reason: `禁止删除或修改未列入 test_resources.data_ips 白名单的已有在用 IP「${ip}」`,
          }
        }
      }
    }
    if (DATA_PLANE_SEGMENT_RE.test(seg)) {
      for (const ip of mgmtIps) {
        if (containsExactIp(seg, ip)) {
          return {
            blocked: true,
            code: 'MGMT_IP_DATA_PLANE_FORBIDDEN',
            reason: `禁止向 SSH 管理面 IP「${ip}」发起业务挂载、打流或网络压测（仅允许使用非管理业务口）`,
          }
        }
      }
    }
  }

  return { blocked: false, code: 'OK', reason: '' }
}

export function buildRuntimeProtectionState(environment, resolvedHosts = {}, snapshots = {}) {
  const nodes = {}
  const allMgmtIpsSet = new Set()
  for (const target of ['host', 'array']) {
    const ep = environment?.[target]
    if (!ep) continue
    const sshIp = resolvedHosts?.[target]?.host || ep.ip || ''
    const rawProt = ep.protected && typeof ep.protected === 'object' ? ep.protected : {}
    const rawTest = ep.test_resources && typeof ep.test_resources === 'object' ? ep.test_resources : {}
    const snap = snapshots?.[target] || null
    const mgmtIps = [...new Set([
      ...(rawProt.mgmt_ips || []),
      ...(snap?.mgmt_ips || []),
      ep.ip, sshIp,
    ].map(normalizeSnapIp).filter(ip => !isIgnoredIp(ip)))]
    for (const ip of mgmtIps) allMgmtIpsSet.add(ip)
    const mgmtNics = [...new Set([
      ...(rawProt.mgmt_nics || []),
      ...(snap?.mgmt_nics || []),
    ].map(normalizeNicName).filter(n => n && n !== 'lo'))]
    const dataNics = [...new Set([
      ...(rawTest.data_nics || []),
      ...(snap?.whitelisted_data_nics || []),
    ].map(normalizeNicName).filter(n => n && n !== 'lo' && !mgmtNics.includes(n)))]
    const dataIps = [...new Set([
      ...(rawTest.data_ips || []),
      ...(snap?.whitelisted_data_ips || []),
    ].map(normalizeSnapIp).filter(ip => !isIgnoredIp(ip) && !mgmtIps.includes(ip)))]

    const hasConfiguredWhitelist = Boolean(
      (rawTest.data_nics?.length || 0) > 0
      || (rawTest.data_ips?.length || 0) > 0
      || (rawTest.port_slots?.length || 0) > 0,
    )
    const enforceInUseLock = snap?.enforce_in_use_lock !== undefined
      ? Boolean(snap.enforce_in_use_lock)
      : (rawProt.strict_isolation === true || hasConfiguredWhitelist)

    const inUseNics = enforceInUseLock
      ? [...new Set(
          (snap?.unlisted_in_use_nics || [])
            .map(normalizeNicName)
            .filter(n => n && !mgmtNics.includes(n) && !dataNics.includes(n)),
        )]
      : []
    const inUseIps = enforceInUseLock
      ? [...new Set(
          (snap?.unlisted_in_use_ips || [])
            .map(normalizeSnapIp)
            .filter(ip => !isIgnoredIp(ip) && !mgmtIps.includes(ip) && !dataIps.includes(ip)),
        )]
      : []
    nodes[target] = {
      id: target,
      ip: sshIp,
      ssh: { ip: sshIp },
      protected: {
        mgmt_ips: mgmtIps,
        mgmt_nics: mgmtNics,
        boot_disks: [...(rawProt.boot_disks || [])],
        ...(rawProt.strict_isolation === true ? { strict_isolation: true } : {}),
        in_use_nics: inUseNics,
        in_use_ips: inUseIps,
      },
      test_resources: {
        data_nics: dataNics,
        data_ips: dataIps,
        ...(Array.isArray(rawTest.port_slots) && rawTest.port_slots.length ? { port_slots: [...rawTest.port_slots] } : {}),
        block_devices: [...(rawTest.block_devices || [])],
        processes: [...(rawTest.processes || [])],
        paths: [...(rawTest.paths || [])],
        allow_reboot: rawTest.allow_reboot === true,
      },
    }
  }
  return { nodes, allMgmtIps: [...allMgmtIpsSet] }
}

function buildInputEnvironmentPayload(environment) {
  return {
    name: environment.name,
    ...((environment.network || environment.device_selection) && environment.array_model ? { array_model: environment.array_model } : {}),
    ...(environment.firmware_version ? { firmware_version: environment.firmware_version } : {}),
    ...(environment.service_topology ? { service_topology: environment.service_topology } : {}),
    // Wiring is descriptive. Do not infer live Link or add ports to a resource whitelist.
    ...(environment.network ? { manual_network: environment.network } : {}),
    ...(environment.device_selection ? { device_selection: environment.device_selection } : {}),
    ...(environment.stimulus_playbook ? { stimulus_playbook: environment.stimulus_playbook } : {}),
    network_isolation_policy: NETWORK_ISOLATION_POLICY,
    has_host: Boolean(environment.host),
    host_ip: environment.host?.ip || '',
    host_mgmt_ssh_ip: environment.host?.ip || '',
    host_default_workdir: environment.host?.default_workdir || '',
    ...(environment.host?.probe_tools?.length ? { host_probe_tools: environment.host.probe_tools } : {}),
    ...(environment.host?.protected ? { host_protected: environment.host.protected } : {}),
    ...(environment.host?.test_resources ? { host_test_resources: environment.host.test_resources } : {}),
    has_array: Boolean(environment.array),
    array_ip: environment.array?.ip || '',
    array_mgmt_ssh_ip: environment.array?.ip || '',
    array_default_process: environment.array?.default_process || '',
    array_default_log_paths: environment.array?.default_log_paths || [],
    ...(environment.array?.probe_tools?.length ? { array_probe_tools: environment.array.probe_tools } : {}),
    ...(environment.array?.protected ? { array_protected: environment.array.protected } : {}),
    ...(environment.array?.test_resources ? { array_test_resources: environment.array.test_resources } : {}),
  }
}

function parsePidList(stdout) {
  return [...new Set(String(stdout || '').trim().split(/\s+/).filter(token => /^\d+$/.test(token)))]
}

export function truncateOutput(text) {
  const value = String(text ?? '')
  if (value.length <= MAX_TRANSCRIPT_FIELD) return value
  return `${value.slice(0, 7500)}\n…（输出过长，中间已省略 ${value.length - 15000} 字符）…\n${value.slice(-7500)}`
}

function liveVerificationRoot(dataRoot) {
  return path.join(path.resolve(dataRoot), '.pangea', 'live-verification')
}

function taskDir(dataRoot, verifyId) {
  if (!VERIFY_ID_RE.test(verifyId || '') || verifyId === '.' || verifyId === '..') {
    throw serviceError('无效的核验任务 ID')
  }
  return path.join(liveVerificationRoot(dataRoot), verifyId)
}

function recordFile(dataRoot, verifyId) {
  return path.join(taskDir(dataRoot, verifyId), 'record.json')
}

const caseOutcomeLabels = { met: '满足预期', not_met: '不满足预期', inconclusive: '未决', not_run: '未执行' }

function outcomeSummary(task) {
  const ordinary = task.mode === 'case'
  const rows = ordinary ? task.case_results
    : task.confirmed_verdicts?.length ? task.confirmed_verdicts : task.draft_verdicts
  const labels = ordinary ? caseOutcomeLabels : LIVE_VERDICT_LABELS
  const counts = new Map()
  let notMet = 0
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = ordinary ? row?.business_outcome : row?.verdict
    if (ordinary && key === 'not_met') notMet++
    const label = typeof key === 'string' && Object.hasOwn(labels, key) ? labels[key] : '未决'
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  return {
    outcome_summary: Array.from(counts, ([label, n]) => `${label} ${n}`).join('，'),
    ...(notMet ? { not_met_count: notMet } : {}),
  }
}

function cleanupSummary(cleanup) {
  if (!['ok', 'failed'].includes(cleanup?.status)) return undefined
  const result = { status: cleanup.status }
  if (cleanup.network_check) {
    const { status, checked, unknown } = cleanup.network_check
    result.network_check = { status, checked, unknown }
  }
  const post = cleanup.post_check
  if (post) {
    const checks = {}
    if (typeof post.pid_changed === 'boolean') checks.pid_changed = post.pid_changed
    if (typeof post.process_alive === 'boolean') checks.process_alive = post.process_alive
    if (Object.keys(checks).length) result.post_check = checks
  }
  return result
}

// A stop is still active while the host restores the environment, regardless of its source.
// Derive this flag for readers only, so it cannot survive the final save.
function cancelling(task) {
  return task.status === 'running' && task.execution_stage === 'cleanup'
    && ['cancelled', 'interrupted'].includes(task._pending_terminal_status)
}

function verificationSummary(task) {
  const text = value => typeof value === 'string' ? value.slice(0, 240) : ''
  const environmentId = task.environment?.id || task.environment_id
  const environmentName = text(task.environment?.name || task.environment_name)
  const { step_index, step_count, target_index, target_count } = task.progress || {}
  const hasStep = task.mode === 'case' && (task.progress?.stage === 'running' || task.failure_stage === 'running')
    && Number.isSafeInteger(step_index) && step_index > 0 && Number.isSafeInteger(step_count) && step_index <= step_count
  const cleanup = cleanupSummary(task.cleanup)
  return {
    id: task.id, name: text(task.name), mode: task.mode, status: task.status,
    ...(task.case_source ? { case_source: task.case_source } : {}),
    ...(task.case_parse ? { case_parse: task.case_parse } : {}),
    run_id: task.run_id, fault_injection_task_id: task.fault_injection_task_id,
    fault_injection_build_id: task.fault_injection_build_id,
    ...(task.build_package && { package_verification: packageVerification(task) }),
    created_at: task.created_at, updated_at: task.updated_at,
    environment: environmentId || environmentName ? { id: environmentId, name: environmentName,
      ...Object.fromEntries(['host_ip', 'array_ip', 'host_series', 'array_series', 'profile_version', 'device_selection']
        .filter(key => task.environment?.[key] != null).map(key => [key, task.environment[key]])) } : null,
    ...(EXECUTION_STAGES.has(task.execution_stage) ? { execution_stage: task.execution_stage } : {}),
    ...(EXECUTION_STAGES.has(task.failure_stage) ? { failure_stage: task.failure_stage } : {}),
    ...(cancelling(task) ? { cancelling: true } : {}),
    progress: task.progress ? {
      stage: task.progress.stage, message: text(task.progress.message),
      ...(hasStep ? { step_index, step_count } : {}),
      ...(hasStep && Number.isSafeInteger(target_count) && target_count > 1 &&
        Number.isSafeInteger(target_index) && target_index > 0 && target_index <= target_count ? { target_index, target_count } : {}),
    } : null,
    ...(cleanup ? { cleanup } : {}),
    error: text(task.error), summary: text(task.summary), ...outcomeSummary(task),
    pending_sync_count: Array.isArray(task.pending_sync_targets) ? task.pending_sync_targets.length : 0,
  }
}

function transcriptFile(dataRoot, verifyId) {
  return path.join(taskDir(dataRoot, verifyId), 'ssh-transcript.jsonl')
}

// Read only archived direct observations. Listing tasks via the service would
// also recover interrupted workers, which is inappropriate for a report view.
export async function directRiskSummary(dataRoot, runId) {
  const byRisk = Object.create(null)
  const root = liveVerificationRoot(dataRoot)
  let incomplete = false
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') incomplete = true
    return []
  })
  for (const entry of entries) {
    if (!entry.isDirectory() || !VERIFY_ID_RE.test(entry.name)) continue
    try {
      const record = JSON.parse(await readFile(recordFile(dataRoot, entry.name), 'utf8'))
      if (record.id !== entry.name || record.run_id !== runId || record.mode !== 'direct_risk'
        || !record.confirmed_at || !['confirmed', 'blocked'].includes(record.status)) continue
      const risks = new Set(record.targets.filter(t => t.kind === 'risk').map(t => t.target_key))
      for (const item of record.confirmed_verdicts) {
        if (!risks.has(item.target_key) || byRisk[item.target_key]?.at >= record.confirmed_at) continue
        byRisk[item.target_key] = { id: record.id, at: record.confirmed_at, verdict: item.verdict,
          notes: item.observed_behavior || item.notes || '' }
      }
    } catch (error) { if (error.code !== 'ENOENT') incomplete = true }
  }
  return { direct_by_risk: byRisk, ...(incomplete ? { direct_warning: '部分免打桩核验记录不可读。' } : {}) }
}

export function safeTokenEqual(provided, expected) {
  const a = Buffer.from(String(provided ?? ''), 'utf8')
  const b = Buffer.from(String(expected ?? ''), 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function readBodyJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0
    const chunks = []
    req.on('data', chunk => {
      total += chunk.length
      if (total > limit) {
        reject(serviceError('请求体过大', 413))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim()
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        reject(serviceError('无效的 JSON 请求体', 400))
      }
    })
    req.on('error', reject)
  })
}

// Keep the Run identity stable in history. Give each requested variant its own
// execution key so validation, receipts and learning cannot collapse variants.
function executionTargets(record) {
  if (record.mode !== 'case') return record.targets
  const used = new Set(record.targets.map(t => t.target_key))
  return record.targets.flatMap(target => {
    if (!Array.isArray(target.variants) || target.variants.length < 2 || target.variant_index != null) return [target]
    return target.variants.map((variant, variant_index) => {
      let key = `${target.target_key}#variant-${variant_index + 1}`
      while (used.has(key)) key += '#'
      used.add(key)
      return { ...target, target_key: key, original_key: target.target_key, variant_index, variants: [variant] }
    })
  })
}

function sourceIdentity(row, target) {
  return {
    ...row,
    ...(target?.original_key ? { target_key: target.original_key, execution_target_key: target.target_key } : {}),
    ...(target?.variant_index != null ? { variant_index: target.variant_index } : {}),
  }
}

export class LiveVerificationService {
  constructor({ environments, readGrants, teamKnowledge, caseSemantics, resolveBuildPackage, withVerifiedBuildPackage, topology = null, ssh, runWorker = null, learnSkills = null, validateModel = null, maxGatewayCalls = null } = {}) {
    this.resolveBuildPackage = resolveBuildPackage
    this.withVerifiedBuildPackage = withVerifiedBuildPackage
    this.burningPackages = new Set()
    this.packageCache = new Map()
    this.startingPackages = new Set()
    this.readGrants = hostReadGrants(readGrants)
    this.caseSemantics = caseSemantics
    this.preparing = new Set()
    this.shutdown = new AbortController()
    this.teamProvider = teamGuideProvider(teamKnowledge)
    this.environments = environments
    this.topology = topology
    this.ssh = ssh
    this.runWorker = runWorker
    this.learnSkills = learnSkills
    this.validateModel = validateModel
    this.maxGatewayCalls = Number.isInteger(maxGatewayCalls) && maxGatewayCalls > 0 ? maxGatewayCalls : null
    this.active = new Map()
    this.lockedIps = new Map()
    this.summaries = new WorkspaceSummaries()
    this.startingCases = new Map()
    this.confirmations = new Map()
  }

  busy() {
    return this.active.size > 0 || this.preparing.size > 0 || this.startingCases.size > 0 || this.startingPackages.size > 0
  }

  // Host-only reader. No action accepts a package path, command or installer.
  async withBurnPackage(dataRoot, fi, input, consume) {
    this.shutdown.signal.throwIfAborted()
    const key = path.resolve(dataRoot) + '\0' + input.build_package?.request_id
    if (this.burningPackages.has(key)) throw serviceError('构建包正在复核或使用中。', 409)
    this.burningPackages.add(key)
    const work = withBurnPackage(this, fi, dataRoot, input, consume)
    this.preparing.add(work)
    try { return await work }
    finally { this.preparing.delete(work); this.burningPackages.delete(key) }
  }

  burnPackage(dataRoot, fi, input) {
    return manualBurn(this, fi, path.resolve(dataRoot), input, path.join(liveVerificationRoot(dataRoot), '.deployments'))
  }

  packageProgress(dataRoot) {
    const root = path.resolve(dataRoot)
    const cached = this.packageCache.get(root)
    if (cached?.until > Date.now()) return cached.result
    const result = packageProgress(this, root, path.join(liveVerificationRoot(root), '.deployments'))
    this.packageCache.set(root, { result, until: Date.now() + 5000 })
    return result
  }

  isBuildPackageInUse(dataRoot, identity) {
    const root = path.resolve(dataRoot)
    for (const start of this.startingPackages) {
      if (root === start.root && sameBuildPackage(start.source, identity)) return true
    }
    for (const [key, entry] of this.active) {
      if (key.startsWith(root + '\0') && sameBuildPackage(entry.buildPackage, identity)) return true
    }
    return false
  }

  getLocks() {
    return Object.fromEntries([...this.lockedIps.entries()].map(([ip, { info }]) => [ip, { ...info }]))
  }

  getEnvironmentLock(envId) {
    if (!envId) return null
    for (const { info } of this.lockedIps.values()) {
      if (info.environment_id === envId || info.profile_ids?.includes(envId)) return { ...info }
    }
    return null
  }

  acquireLocks(environment, owner, activity = null) {
    const keys = [...new Set([
      environment?.host?.ip,
      environment?.array?.ip,
      environment?.network ? `env:${environment.id}` : '',
      ...(environment?.device_ids || []).map(id => 'device:' + id),
      ...(environment?.lock_ips || []),
      environment?.host?.legacy_alias ? `alias:${environment.host.legacy_alias}` : '',
      environment?.array?.legacy_alias ? `alias:${environment.array.legacy_alias}` : '',
      !environment?.host?.ip && !environment?.array?.ip && !environment?.host?.legacy_alias && !environment?.array?.legacy_alias && environment?.id ? `env:${environment.id}` : '',
    ].filter(Boolean))]
    for (const key of keys) {
      const holder = this.lockedIps.get(key)
      if (holder && holder.owner !== owner) {
        if (holder.info.activity) throw serviceError(`目标环境 ${key} 正被 ${holder.info.activity} 占用，请稍后再试`, 409)
        throw serviceError(`目标环境 ${key} 正被核验任务「${holder.info.verify_id}」占用，请等待其完成或停止后再启动`, 409)
      }
    }
    const info = { ...(activity ? { activity } : { verify_id: owner }), environment_id: environment.id, environment_name: environment.name, started_at: new Date().toISOString() }
    if (environment.profile_ids) info.profile_ids = [...environment.profile_ids, ...(environment.lock_profiles || [])]
    if (environment.device_ids) info.device_ids = environment.device_ids
    for (const key of keys) this.lockedIps.set(key, { owner, info })
    return keys
  }

  releaseLocks(ips, owner) {
    for (const ip of ips || []) {
      if (this.lockedIps.get(ip)?.owner === owner) this.lockedIps.delete(ip)
    }
  }

  async readRecord(dataRoot, verifyId) {
    const file = recordFile(dataRoot, verifyId)
    const activeKey = `${path.resolve(dataRoot)}\0${verifyId}`
    const wasActive = this.active.has(activeKey)
    let record
    try {
      record = JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      if (error?.code === 'ENOENT') throw serviceError(`未找到核验任务：${verifyId}`, 404)
      return { id: verifyId, status: 'unreadable', error: error.message }
    }
    if (ACTIVE_STATUSES.has(record.status) && !this.active.has(activeKey)) {
      if (wasActive) {
        try { return JSON.parse(await readFile(file, 'utf8')) } catch {}
      }
      record = { ...record, status: 'interrupted', error: record.error || '宿主进程重启，原核验任务已中断' }
      if (EXECUTION_STAGES.has(record.execution_stage)) record.failure_stage ??= record.execution_stage
      if (record.mode === 'case' || record.execution_stage) {
        record.progress = { ...record.progress, stage: 'interrupted', message: '任务中断，环境恢复未确认。请先核对上次实录。' }
      }
      if (record.mode === 'case' && record.id === verifyId && Array.isArray(record.targets)) {
        await closeJournal(taskDir(dataRoot, verifyId), record, executionTargets(record), () => this.readTranscript(dataRoot, verifyId))
      }
      try { await writeTaskStoreFile(file, `${JSON.stringify(record, null, 2)}\n`) } catch {}
    }
    return record
  }

  async readTranscript(dataRoot, verifyId, { recent = false } = {}) {
    try {
      const file = transcriptFile(dataRoot, verifyId)
      const parse = line => {
        try { return JSON.parse(line) } catch { return null }
      }
      let text
      if (recent) {
        // Polling the compact inspector must not repeatedly load a long run's
        // entire output. Archive, evidence and detail reads still use all rows.
        const handle = await open(file, 'r')
        try {
          const { size } = await handle.stat()
          // One script can exceed the normal polling window. Read backwards
          // until we have 50 complete JSONL rows. Join on a line boundary
          // before decoding so a UTF-8 character can straddle two blocks.
          const chunks = []
          let start = size, lines = 0
          while (start && lines <= 50) {
            const block = Buffer.alloc(Math.min(start, 512 * 1024))
            start -= block.length
            let pos = 0
            while (pos < block.length) {
              const { bytesRead } = await handle.read(block, pos, block.length - pos, start + pos)
              if (!bytesRead) throw new Error('读取期间核验记录已变化')
              pos += bytesRead
            }
            chunks.push(block)
            for (let n = block.indexOf(10); n >= 0 && lines <= 50; n = block.indexOf(10, n + 1)) lines++
            if (start && lines > 1 && lines <= 50) {
              // An older unnumbered legacy dump may precede the first
              // receipt. Keep it out of polling, even for short runs.
              const begin = block.indexOf(10) + 1
              const end = block.indexOf(10, begin)
              if (end >= 0) {
                const first = parse(block.toString('utf8', begin, end))
                if (first?.seq === 1 || /^cmd-0*1$/.test(first?.command_id)) break
              }
            }
          }
          const buffer = Buffer.concat(chunks.reverse())
          text = buffer.toString('utf8', start ? buffer.indexOf(10) + 1 : 0)
        } finally { await handle.close() }
      } else text = await readFile(file, 'utf8')
      return text.split(/\r?\n/).filter(Boolean).map(parse).filter(Boolean)
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
  }

  async list(dataRoot) {
    const root = liveVerificationRoot(dataRoot)
    let entries
    try { entries = await readdir(root, { withFileTypes: true }) } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
    const tasks = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !VERIFY_ID_RE.test(entry.name)) continue
      tasks.push(await this.readRecord(dataRoot, entry.name))
    }
    return tasks.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
  }

  async listSummaries(dataRoot, { passive = false } = {}) {
    const root = liveVerificationRoot(dataRoot)
    let entries
    try { entries = await readdir(root, { withFileTypes: true }) } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
    const dirs = entries.filter(entry => entry.isDirectory() && VERIFY_ID_RE.test(entry.name))
    const rows = await mapRecords(dirs, async ({ name: verifyId }) => {
      const key = `${path.resolve(dataRoot)}\0${verifyId}`
      try {
        return await this.summaries.read(recordFile(dataRoot, verifyId), async () => {
          // Package status polls never recover workers or write to task files.
          const task = passive ? JSON.parse(await readFile(recordFile(dataRoot, verifyId), 'utf8'))
            : await this.readRecord(dataRoot, verifyId)
          if (task?.id !== verifyId || typeof task.status !== 'string' || !task.status || task.status === 'unreadable') {
            throw new Error('核验记录不可读')
          }
          if (!passive) await this.readCaseProgress(dataRoot, verifyId, task)
          return verificationSummary(task)
        }, { active: () => this.active.has(key) })
      } catch (error) {
        if (error.code === 'ENOENT' || error.statusCode === 404) return null
        return { id: verifyId, status: 'unreadable', error: '核验记录不可读' }
      }
    })
    return rows.filter(Boolean).sort(newestFirst)
  }

  getTranscriptPath(dataRoot, verifyId) {
    return transcriptFile(dataRoot, verifyId)
  }

  readLivePreview(dataRoot, verifyId, streamId) {
    const active = this.active.get(`${path.resolve(dataRoot)}\0${verifyId}`)
    return active?.activity?.streams.get(streamId)?.read()
  }

  async get(dataRoot, verifyId, { recent = false } = {}) {
    const task = await this.readRecord(dataRoot, verifyId)
    const transcript = await this.readTranscript(dataRoot, verifyId, { recent })
    await this.readCaseProgress(dataRoot, verifyId, task)
    if (cancelling(task)) task.cancelling = true
    const active = this.active.get(`${path.resolve(dataRoot)}\0${verifyId}`)
    if (active?.metrics && task.id === verifyId && ACTIVE_STATUSES.has(task.status)) {
      task.execution_metrics = structuredClone(active.metrics)
    }
    task.activity = task.id === verifyId && ACTIVE_STATUSES.has(task.status) && active?.activity
      ? await active.activity.read(task.execution_stage, verifyId, transcript) : []
    if (task.status === 'running' && task.execution_stage === 'running' && !task.activity.length) {
      const waiting = executionWait(active?.metrics)
      if (waiting) task.activity.push(waiting)
    }
    if (task.id === verifyId && task.mode === 'case' && Array.isArray(task.targets)) {
      if (recoveryProblem(task.cleanup)) for (const row of task.case_results || []) row.cleanup_verified = false
      task.work_targets = executionTargets(task)
      if (!recent) task.work_plan ??= await loadJournal(taskDir(dataRoot, verifyId), task.work_targets, transcript)
    }
    if (task.build_package && !recent) {
      task.local_package = await localBuildPackage(this.resolveBuildPackage, dataRoot, task.build_package)
    }
    return { task, transcript }
  }

  async getCaseReport(dataRoot, verifyId) {
    const task = await this.readRecord(dataRoot, verifyId)
    if (task.id !== verifyId || task.mode !== 'case' || !Array.isArray(task.targets)) throw serviceError('无效的用例核验记录')
    if (task.diagnostic?.report_file) {
      try { return withCaseRecovery(await savedCaseReport(dataRoot, task), task.cleanup) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }
    const detail = await this.get(dataRoot, verifyId)
    return caseReport(detail.task, detail.transcript, detail.task.work_targets)
  }

  async readCaseProgress(dataRoot, verifyId, task) {
    if (task.mode === 'case' && task.status === 'running' && task.progress?.stage === 'running') {
      try {
        const file = path.join(taskDir(dataRoot, verifyId), 'scratch', 'case-progress.json')
        const { target_key, step_index } = JSON.parse(await readFile(file, 'utf8'))
        const targets = executionTargets(task)
        const position = targets.findIndex(t => t.target_key === target_key)
        const target = targets[position]
        if (Number.isInteger(step_index) && step_index > 0 && step_index <= target?.steps?.length) {
          task.progress = sourceIdentity({
            stage: 'running', target_key, step_index, step_count: target.steps.length,
            ...(targets.length > 1 ? { target_index: position + 1, target_count: targets.length } : {}),
            message: `正在核验第 ${step_index} 步`,
          }, target)
        }
      } catch { /* No business command has reported progress yet. */ }
    }
  }

  async saveRecord(dataRoot, record) {
    record.updated_at = new Date().toISOString()
    await writeTaskStoreFile(recordFile(dataRoot, record.id), `${JSON.stringify(record, null, 2)}\n`)
    if (record.build_package && record.confirmed_at) this.packageCache.delete(path.resolve(dataRoot))
    return record
  }

  async prepareCases(batch, settings = {}) {
    const signal = settings.signal ? AbortSignal.any([settings.signal, this.shutdown.signal]) : this.shutdown.signal
    signal.throwIfAborted()
    const work = parseCaseBatch(batch, { ...settings, signal, caseSemantics: this.caseSemantics })
    this.preparing.add(work)
    try { return await work } finally { this.preparing.delete(work) }
  }

  async startCases(batch, settings, receivedAt = Date.now()) {
    // The analysis route has already loaded the authoritative Run. Count
    // that work from receipt of the POST, using the host's clock only.
    const sourceMs = Math.max(0, Date.now() - receivedAt)
    const { request, adapter_ms, sheet } = await prepareCaseInput(batch, settings)
    return this.start(request, { receivedAt, sourceMs, adapter_ms, sheet })
  }

  async start(input = {}, ingress = { receivedAt: Date.now() }) {
    this.shutdown.signal.throwIfAborted()
    if (input.mode !== 'case') {
      // Only the host route can supply the association. An HTTP payload may
      // neither choose a file nor override the actual task's saved receipt.
      const source = input.mode !== 'direct_risk' && ingress.buildPackage
      if (!source) return this.startTask(input)
      const lease = { root: path.resolve(input.dataRoot), source }
      if (this.burningPackages.has(lease.root + '\0' + source.request_id))
        throw serviceError('构建包正在复核或使用中，请稍后再试。', 409)
      this.startingPackages.add(lease)
      try {
        const local = await localBuildPackage(this.resolveBuildPackage, input.dataRoot, source)
        const record = await this.startTask(input, { buildPackage: { ...source, state_at_start: local.state } })
        return { ...record, local_package: local }
      } finally {
        // startTask publishes to active before returning. A failed start
        // releases this provisional lease without leaving a permanent pin.
        this.startingPackages.delete(lease)
      }
    }
    const key = JSON.stringify([input.dataRoot, input.environment_id, input.network_selection, input.run_id,
      input.case_source, input.skill_library_id, input.provider_id, input.agent_model, input.learning_model, input.execution_effort,
      input.targets, taskHints(input.task_hints), caseGuides(input.task_hints), input.instructions || ''])
    if (this.startingCases.has(key)) return this.startingCases.get(key)
    const start = this.startTask(input, ingress)
    this.startingCases.set(key, start)
    try { return await start } finally { this.startingCases.delete(key) }
  }

  async resolveEnvironment(input) {
    const envId = input.environment_id
    if (!envId) throw serviceError('请选择目标真机环境')
    const fromInventory = isVerificationSelection(envId)
    const saved = structuredClone(await (fromInventory
      ? this.topology && resolveVerificationNetwork(this.topology, this.environments, envId, input.network_selection)
      : this.environments?.get(envId)))
    if (!saved) throw serviceError(`未找到目标环境：${envId}`, 404)
    if (!fromInventory && input.network_selection != null) {
      const { profile_version, paths, host_interfaces, host, array } = input.network_selection
      if (paths != null || host_interfaces != null || host != null || array != null) {
        throw serviceError('请选择已保存组网后再指定目标和对照路径。', 409)
      }
      if (profile_version !== (saved.updated_at || '')) throw serviceError('连接已变更，请重新选择核验环境。', 409)
    }
    return saved
  }

  async startTask(input, ingress = {}) {
    const {
      dataRoot, cwd, name = '', mode = 'fault_injection', environment_id: envId,
      provider_id: providerId = '', agent_model: agentModel = '',
      execution_effort: effort = '', learning_model: learningModel = '', skill_library_id: libraryId = '',
      run_id: runId = '', fault_injection_task_id: fiTaskId = '', fault_injection_build_id: fiBuildId = '',
      targets = [], marker_strings: markerStrings = [], points = [], profiles = [], replace_files: replaceFiles = [],
      analysis_context: analysisContext = null, tool_reference_files: toolReferenceFiles = [], reference_items: referenceItems = [],
      reference_warnings: referenceWarnings = [],
      target_process: targetProcess = '', target_pid: targetPid = '', target_binary: targetBinary = '',
      knowledge_pack_dir: knowledgePackDir = '',
      instructions = '', max_gateway_calls: maxGatewayCallsInput = null,
    } = input
    if (!dataRoot) throw serviceError('data_root 不能为空')
    if (!envId) throw serviceError('请选择目标真机环境')
    if (!['', 'low', 'medium', 'high'].includes(effort)) throw serviceError('无效的执行推理强度')
    if (typeof learningModel !== 'string') throw serviceError('无效的学习模型')
    const fromInventory = isVerificationSelection(envId)
    const resolveEnvironment = () => this.resolveEnvironment(input)
    const saved = await resolveEnvironment()
    const hints = taskHints(input.task_hints)
    const guides = mode === 'case' ? caseGuides(input.task_hints) : null
    const environment = {
      ...saved,
      ...(hints.deployment ? { deployment: hints.deployment } : {}),
      ...(hints.array_model ? { array_model: hints.array_model } : {}),
      ...(hints.firmware_version ? { firmware_version: hints.firmware_version } : {}),
    }
    if (!Array.isArray(targets) || targets.length === 0) throw serviceError('请至少选择一个待核验的风险或用例')
    const normalizeStart = performance.now()
    const normalizedTargets = targets.map(item => {
      const normalized = {
        target_key: String(item.target_key || item.case_key || item.risk_id || item.key || '').trim(),
        ...(item.display_id ? { display_id: String(item.display_id).trim() } : {}),
        title: String(item.title || item.target_key || '').trim(),
        kind: item.kind === 'risk' ? 'risk' : 'case',
        severity: item.severity || '',
        trigger: item.trigger || '',
        ...(Array.isArray(item.interleaving_or_path) && item.interleaving_or_path.length ? { interleaving_or_path: item.interleaving_or_path } : {}),
        ...(item.system_result ? { system_result: item.system_result } : {}),
        ...(item.runtime_uncertainty ? { runtime_uncertainty: item.runtime_uncertainty } : {}),
        external_observation: item.external_observation || '',
        ...(item.exclusion_condition ? { exclusion_condition: item.exclusion_condition } : {}),
        ...(item.entry ? { entry: item.entry } : {}),
        ...(item.preconditions ? { preconditions: item.preconditions } : {}),
        ...(item.steps ? { steps: item.steps } : {}),
        ...(item.expected_results ? { expected_results: item.expected_results } : {}),
        ...(item.execution_readiness ? { execution_readiness: item.execution_readiness } : {}),
        ...(item.observability ? { observability: item.observability } : {}),
        ...(item.observation && ['paste', 'import', 'api'].includes(input.case_source?.kind)
          ? { observation: item.observation } : {}),
        ...(item.cleanup ? { cleanup: item.cleanup } : {}),
        ...(Array.isArray(item.source_evidence) && item.source_evidence.length ? { source_evidence: item.source_evidence } : {}),
        ...(Array.isArray(item.tool_notes) && item.tool_notes.length ? { tool_notes: item.tool_notes } : {}),
        ...(item.case_key ? { case_key: String(item.case_key).trim() } : {}),
        ...(item.source_fi_task_id ? { source_fi_task_id: item.source_fi_task_id } : {}),
        ...(item.source_run_id ? { source_run_id: item.source_run_id } : {}),
      }
      for (const key of ['case_hash', 'variant_index', 'variants', 'unit_id', 'verification_goal', 'readiness_reason',
        'coverage_refs', 'coverage_unlinked', 'linked_risk_ids', 'constraints', 'domain', 'test_level', 'instrumentation', 'missing_execution_conditions']) {
        if (item[key] != null) normalized[key] = item[key]
      }
      if (mode === 'fault_injection') {
        const scope = Array.isArray(item.point_ids) ? item.point_ids : casePointIds({ points, profiles }, normalized.case_key || normalized.target_key)
        if (scope) normalized.point_ids = scope
      }
      return normalized
    }).filter(item => item.target_key)
    const keyCounts = new Map()
    for (const t of normalizedTargets) keyCounts.set(t.target_key, (keyCounts.get(t.target_key) || 0) + 1)
    for (const t of normalizedTargets) {
      if ((keyCounts.get(t.target_key) || 0) > 1 && (t.source_run_id || t.source_fi_task_id)) {
        t.case_key = t.case_key || t.target_key
        t.target_key = `${t.source_run_id || 'run'}::${t.source_fi_task_id || 'task'}::${t.case_key}`
      }
      t.content_hash = createHash('sha256').update(JSON.stringify(t)).digest('hex').slice(0, 16)
    }
    if (!normalizedTargets.length) throw serviceError('核验目标缺少有效的 target_key')
    const plans = mode === 'case' ? normalizedTargets.map(planCase) : null
    const adapterMs = (ingress.adapter_ms || 0) + (ingress.sourceMs || 0)
    const caseParse = plans && {
      schema_version: 1, count: plans.length, adapter_ms: adapterMs,
      elapsed_ms: adapterMs + performance.now() - normalizeStart,
      ...(ingress.sheet ? { sheet: ingress.sheet } : {}),
      candidates: plans.filter(p => p.first_read.status === 'candidate').length,
    }
    if (!this.runWorker) throw serviceError('当前运行时未配置核验执行器', 503)
    let resolvedModel = agentModel
    if (libraryId) {
      if (mode !== 'case' || (hints.firmware_version && hints.firmware_version !== saved.firmware_version)) {
        throw serviceError('项目资料仅适用于版本已确认的普通核验', 400)
      }
      try { await getSkillLibrary({ dataRoot, libraryId, environment: saved, targets: normalizedTargets }) }
      catch (error) { throw serviceError(error.message, 400) }
    }
    let resolvedLearning = mode === 'case' && (runId || libraryId) ? learningModel.trim() : ''
    if (this.validateModel) {
      const validated = await this.validateModel({ providerId, model: agentModel, cwd })
      if (typeof validated === 'string' && validated.trim()) resolvedModel = validated.trim()
      if (resolvedLearning && resolvedLearning !== resolvedModel) {
        const model = await this.validateModel({ providerId, model: resolvedLearning, cwd })
        if (typeof model === 'string' && model.trim()) resolvedLearning = model.trim()
      }
    }

    const holder = mode === 'case' && (environment.device_selection
      ? this.lockedIps.get(environment.host?.ip || environment.array?.ip)?.info : this.getEnvironmentLock(envId))
    if (holder?.verify_id && this.active.has(`${path.resolve(dataRoot)}\0${holder.verify_id}`)) {
      const current = await this.readRecord(dataRoot, holder.verify_id)
      if (current.environment?.id === envId
          && JSON.stringify(current.environment?.network) === JSON.stringify(environment.network)
          && JSON.stringify(current.environment?.device_selection) === JSON.stringify(environment.device_selection)
          && current.environment?.profile_version === environment.updated_at
          && current.mode === 'case' && current.run_id === (runId || null) && ACTIVE_STATUSES.has(current.status)
          && JSON.stringify(current.case_source) === JSON.stringify(input.case_source)
          && current.provider_id === providerId && current.agent_model === resolvedModel
          && (current.skill_library_id || '') === libraryId
          && (current.learning_model || '') === resolvedLearning && (current.execution_effort || '') === effort
          && JSON.stringify(current.task_hints || {}) === JSON.stringify(hints)
          && Boolean(current.team_knowledge_selected) === Boolean(guides)
          && (!guides || sameGuides(current.team_knowledge_list || [current.team_knowledge], guides))
          && current.instructions === String(instructions || '').trim()
          && current.targets.length === normalizedTargets.length
          && normalizedTargets.every(t => current.targets.some(other => other.content_hash === t.content_hash))) {
        return current
      }
    }
    // Only the first target can be pre-read. On an unprepared invocation
    // infer it before taking a device lock, then recheck the actual route.
    if (plans && this.caseSemantics && this.readGrants.some(g => g?.domain === normalizedTargets[0].domain) &&
        !instructions && !Object.keys(hints || {}).length && !knowledgePackDir) {
      const began = performance.now()
      const parsed = await this.caseSemantics.parse(normalizedTargets[0], {
        dataRoot, signal: this.shutdown.signal, plan: plans[0],
      })
      plans[0] = parsed.plan
      caseParse.semantic = parsed.metrics
      caseParse.elapsed_ms += performance.now() - began
      caseParse.candidates = plans.filter(p => p.first_read.status === 'candidate').length
    }
    this.shutdown.signal.throwIfAborted()
    const verifyId = `lv-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${randomUUID().slice(0, 6)}`
    const lockedIps = this.acquireLocks(environment, verifyId)
    let scratchDirectory
    let record, teamGuide
    const resolvedHosts = {}
    try {
      // Model validation may have taken time. Recheck the selected references under lock.
      if (fromInventory || saved.updated_at) {
        const fresh = await resolveEnvironment()
        if (JSON.stringify(fresh) !== JSON.stringify(saved)) throw serviceError('设备连接已变更，请重新选择核验环境。', 409)
      }
      // Pin once before SSH. Only the public identity belongs in the task
      // record. Keep the checked body and withdrawal guard in this execution.
      if (mode === 'case' && !libraryId) {
        teamGuide = await bindTeamGuide(this.teamProvider, {
          dataRoot, targets: executionTargets({ mode, targets: normalizedTargets }), environment, selections: guides,
        })
      }
      const knowledge = teamGuide?.binding
      if (guides && !knowledge) {
        throw serviceError('无法绑定所选团队指南，请核对团队知识源、用例领域和项目已有的优先资料。', 409)
      }
      if (guides && !sameGuides(teamGuide.bindings, guides)) {
        throw serviceError('团队指南版本已变化，请重新展开核验条件并选择。', 409)
      }
      if (typeof this.ssh?.resolve === 'function') {
        if (environment.host) {
          resolvedHosts.host = await this.ssh.resolve(environment.host_alias || endpointAlias(environment.id, 'host'))
        }
        if (environment.array) {
          resolvedHosts.array = await this.ssh.resolve(environment.array_alias || endpointAlias(environment.id, 'array'))
        }
        if (fromInventory) {
          for (const [role, host] of Object.entries(resolvedHosts)) {
            const endpoint = environment[role]
            if (host?.host !== endpoint.ip || (host.port ?? 22) !== (endpoint.port ?? 22) ||
                (endpoint.username && host.user !== endpoint.username)) {
              throw serviceError('设备 SSH 登录目标已变更，请重新读取并确认。', 409)
            }
          }
        }
      }
      // Model validation may yield while the user edits an endpoint. Never
      // send a probe to an address different from the one we locked.
      if (mode === 'case' && (this.readGrants.length || libraryId || this.teamProvider)) {
        const current = fromInventory ? saved : await this.environments.get(envId)
        for (const role of ['host', 'array']) {
          const endpoint = saved[role]
          const actual = resolvedHosts[role]
          if (!current || current.id !== saved.id || current.firmware_version !== saved.firmware_version ||
              current.array_model !== saved.array_model || current.deployment !== saved.deployment ||
              current[role]?.ip !== endpoint?.ip || current[role]?.username !== endpoint?.username ||
              (current[role]?.port ?? 22) !== (endpoint?.port ?? 22) ||
              (endpoint && !endpoint.legacy_alias && this.ssh?.resolve &&
               (actual?.host !== endpoint.ip || actual?.user !== endpoint.username ||
                (actual?.port ?? 22) !== (endpoint.port ?? 22)))) {
            throw serviceError('目标连接或环境版本已变更，请重新选择核验环境', 409)
          }
        }
      }
      const effectiveProcess = String(targetProcess || environment.array?.default_process || '').trim()
      const markers = [...new Set((Array.isArray(markerStrings) ? markerStrings : []).map(v => String(v ?? '').trim()).filter(Boolean))]
      const effectiveMaxCalls = Number.isInteger(maxGatewayCallsInput) && maxGatewayCallsInput > 0
        ? maxGatewayCallsInput
        : this.maxGatewayCalls
      const verifySettings = await readVerifySettings(dataRoot)
      const includePack = mode !== 'case' || (await Promise.all(
        [verifySettings.knowledge_pack_dir, verifySettings.official_knowledge_pack_dir].filter(Boolean)
          .map(dir => stat(dir).then(info => info.isDirectory()).catch(() => false)),
      )).some(Boolean)
      const effectiveKnowledgePackDir = String(knowledgePackDir || (includePack && verifySettings.knowledge_pack_dir) || '').trim()
      record = {
        schema_version: 1,
        id: verifyId,
        ...(knowledge ? { team_knowledge: knowledge, team_knowledge_list: teamGuide.bindings } : {}),
        ...(guides ? { team_knowledge_selected: true } : {}),
        name: String(name || '').trim() || `真机核验 · ${environment.name}`,
        mode: ['case', 'direct_risk'].includes(mode) ? mode : 'fault_injection',
        ...(mode === 'case' ? { case_results: [], case_parse: caseParse } : {}),
        execution_stage: 'preflight',
        progress: { stage: 'preflight', message: '正在核对目标环境与 SSH 管理口' },
        status: 'preflight',
        created_at: new Date(ingress.receivedAt ?? Date.now()).toISOString(),
        updated_at: new Date().toISOString(),
        run_id: runId || null,
        fault_injection_task_id: fiTaskId || null,
        fault_injection_build_id: fiBuildId || null,
        ...(ingress.buildPackage && { build_package: ingress.buildPackage }),
        environment: {
          id: environment.id,
          name: environment.name,
          ...(environment.network ? { network: environment.network } : {}),
          ...(environment.device_selection ? { device_selection: environment.device_selection } : {}),
          ...(environment.updated_at ? { profile_version: environment.updated_at } : {}),
          ...(environment.host?.device_series ? { host_series: environment.host.device_series } : {}),
          ...(environment.array?.device_series ? { array_series: environment.array.device_series } : {}),
          ...(environment.firmware_version ? { firmware_version: environment.firmware_version } : {}),
          host_ip: environment.host?.ip || '',
          array_ip: environment.array?.ip || '',
        },
        has_array: Boolean(environment.array),
        provider_id: providerId,
        agent_model: resolvedModel,
        ...(effort ? { execution_effort: effort } : {}),
        ...(libraryId ? { skill_library_id: libraryId } : {}),
        ...(resolvedLearning ? { learning_model: resolvedLearning } : {}),
        ...(mode === 'case' && input.case_source ? { case_source: input.case_source } : {}),
        target_process: effectiveProcess,
        target_pid: String(targetPid || '').trim(),
        target_binary: String(targetBinary || '').trim(),
        knowledge_pack_dir: effectiveKnowledgePackDir,
        marker_strings: markers,
        targets: normalizedTargets,
        ...(Object.keys(hints).length ? { task_hints: hints } : {}),
        instructions: String(instructions || '').trim(),
        max_gateway_calls: effectiveMaxCalls,
        gateway_calls_used: 0,
        preflight: null,
        worker_session: null,
        registered_cleanups: [],
        reference_warnings: Array.isArray(referenceWarnings) ? referenceWarnings.map(String).filter(Boolean) : [],
        recorded_card_feedback: [],
        draft_verdicts: [],
        confirmed_verdicts: [],
        confirmed_at: null,
        summary: '',
        cleanup: null,
        sync_warnings: [],
        synced_fi_verdicts: {},
        error: '',
      }
      // Every visible task directory needs a record. After admission, shutdown
      // waits for the local writes, then for this task to finish under active.
      this.shutdown.signal.throwIfAborted()
      const dir = taskDir(dataRoot, verifyId)
      scratchDirectory = path.join(dir, 'scratch')
      const saving = (async () => {
        await mkdir(scratchDirectory, { recursive: true })
        if (plans) await writeTaskStoreFile(path.join(dir, 'case-plan.json'), JSON.stringify({
          schema_version: 1, source: record.case_source, cases: plans,
        }))
        await this.saveRecord(dataRoot, record)
      })()
      this.preparing.add(saving)
      try { await saving } finally { this.preparing.delete(saving) }
    } catch (error) {
      this.releaseLocks(lockedIps, verifyId)
      throw error
    }

    const controller = new AbortController()
    const key = `${path.resolve(dataRoot)}\0${verifyId}`
    const activity = new LiveActivity(environment.network)
    const clock = executionClock(record.created_at)
    record.execution_metrics = clock.metrics
    const runPromise = this.executeTask({
      clock, plans, teamGuide,
      dataRoot, cwd, record, environment, resolvedHosts, lockedIps, scratchDirectory, points, profiles, replaceFiles, activity,
      analysisContext, toolReferenceFiles, referenceItems, maxGatewayCalls: record.max_gateway_calls,
      signal: AbortSignal.any([controller.signal, this.shutdown.signal]),
    }).finally(() => {
      this.releaseLocks(lockedIps, verifyId)
      this.active.delete(key)
    })
    this.active.set(key, { controller, done: runPromise, verifyId, activity, metrics: clock.metrics, buildPackage: record.build_package })
    // A failed final save must not terminate the Desktop host. Keep the
    // original promise observable to cancel/shutdown callers.
    runPromise.catch(error => console.error('[live-verification]', verifyId, error.message))
    return record
  }

  async executeTask({ clock, plans, teamGuide, dataRoot, cwd, record, environment, resolvedHosts = {}, scratchDirectory, points, profiles, replaceFiles, analysisContext = null, toolReferenceFiles = [], referenceItems = [], maxGatewayCalls = null, signal, activity }) {
    const effectiveMaxCalls = Number.isInteger(maxGatewayCalls) && maxGatewayCalls > 0 ? maxGatewayCalls : null
    const tFile = transcriptFile(dataRoot, record.id)
    const gatewayConfigPath = path.join(scratchDirectory, '.gateway.json')
    const canUseUnifiedGateway = typeof this.ssh?.createSession === 'function'
      && !environment.host?.legacy_alias
      && !environment.array?.legacy_alias
    const pvLoaded = canUseUnifiedGateway && !signal.aborted ? await loadPangeaVerify() : null
    const usePvGateway = Boolean(pvLoaded?.mod?.startGatewaySession)
    const ordinary = record.mode === 'case'
    const allowFeedback = !record.case_source || record.case_source.kind === 'analysis'
    const inputPath = path.join(scratchDirectory, 'input.json')
    const outputPath = path.join(scratchDirectory, 'result.json')
    let skillContext, workerResults, generated
    const targets = executionTargets(record)
    const byKey = new Map(targets.map(t => [t.target_key, t]))
    const sourceRows = rows => rows.map(row => sourceIdentity(row, byKey.get(row.target_key)))
    const onWorkerOperation = (route, body, phase = 'running') => {
      if (phase !== 'running') return activity.observe(route, body, undefined, phase)
      const key = typeof body.case_key === 'string' ? body.case_key.trim() : ''
      const target = ordinary && byKey.get(key)
      const step = body.step
      const valid = target && Number.isSafeInteger(step) && step > 0 && step <= target.steps?.length
      // This is provenance, not a pass/fail claim. Never infer the case
      // from the last globally written progress hint during a batch.
      return activity.observe(route, body, valid ? { case_key: key, step } : undefined)
    }
    const archive = () => closeJournal(taskDir(dataRoot, record.id), record, targets, () => this.readTranscript(dataRoot, record.id))
    const stopWorker = new AbortController()
    const workerSignal = AbortSignal.any([signal, stopWorker.signal])
    let receipts
    const stopForArray = row => {
      const reason = arrayBlockReason(row)
      if (!reason || workerSignal.aborted) return
      record.environment_block = { reason, command_id: row.command_id }
      stopWorker.abort(new Error(reason))
    }
    const markUnavailable = (message, commandIds, guidance) => {
      record.error = message
      const unavailable = targets.map(t => ({
        target_key: t.target_key,
        ...(ordinary
          ? { business_outcome: 'not_run', steps: [], coverage: { outcome: t.coverage_refs?.length ? 'unverified' : 'not_required' } }
          : { verdict: 'blocked', hits: '' }),
        evidence_command_ids: commandIds, observed_behavior: message,
        cleanup_verified: !ordinary && !record.environment_block, notes: guidance,
      }))
      if (record.status === 'blocked') record.progress = { stage: 'blocked', message }
      if (ordinary) record.case_results = sourceRows(unavailable)
      else record.draft_verdicts = unavailable
    }
    const onFailure = error => {
      // Record the triggering phase before either gateway enters its finally block.
      record.failure_stage = record.execution_stage
      if (record.environment_block) {
        record._pending_terminal_status = 'blocked'
        const { reason, command_id } = record.environment_block
        markUnavailable(reason + '，已停止核验', [command_id], '未尝试拉起进程。已执行的操作和恢复情况见回执及清理记录。')
      } else if (signal.aborted) {
        // The first abort wins, even if the host closes while a user stop is draining.
        const interrupted = signal.reason === this.shutdown.signal.reason
        record._pending_terminal_status = interrupted ? 'interrupted' : 'cancelled'
        record.error = interrupted ? '宿主关闭，真机核验已中断' : '用户已停止本次真机核验'
      } else {
        record._pending_terminal_status = 'failed'
        record.error = error instanceof Error ? error.message : String(error)
      }
    }
    const acceptPreflight = async preflight => {
      clock.mark('preflight_done')
      record.preflight = preflight
      signal.throwIfAborted()
      if (!preflight.ok) {
        record.status = 'blocked'
        clock.mark('finished')
        record.failure_stage = 'preflight'
        markUnavailable(preflight.error || 'Stage-0 在位预检未通过', preflight.command_ids || [], preflight.guidance || '')
        if (ordinary) await archive()
        await this.saveRecord(dataRoot, record)
        return false
      }
      record.status = 'running'
      record.execution_stage = 'preparing'
      record.progress = { stage: ordinary ? 'learning' : 'preparing', message: '正在核对业务步骤和工具资料' }
      await this.saveRecord(dataRoot, record)
      return true
    }
    // The provider may still have an active MCP peer after returning its
    // result. Seal new worker executions before sending EOF. Accepted work
    // and host-owned cleanup still complete under the original device lock.
    let engine
    // Recheck the pinned release before accepting worker I/O and the final
    // result. Host-owned recovery stays available if guidance is withdrawn.
    const checkGuide = async () => {
      try { await teamGuide.check() } catch (error) {
        const reason = new Error('团队知识已停用或无法核对，停止本次核验。' + error.message)
        stopWorker.abort(reason)
        throw reason
      }
      workerSignal.throwIfAborted()
    }
    let workerClosing = false
    const endedMessage = '核验执行会话正在释放，已停止接收新业务请求'
    const trackReceipt = row => {
      clock.receipt(row)
      engine?.receipt(row)
    }
    const runMonitoredWorker = async (options, observe) => {
      if (usePvGateway) receipts = await followArrayReceipts(tFile, stopForArray, trackReceipt)
      let monitor, checking = false
      try {
        if (teamGuide) {
          await checkGuide()
          // A worker may be waiting without gateway traffic. Also stop an
          // idle worker when its pinned guide is withdrawn.
          monitor = setInterval(async () => {
            if (checking || workerSignal.aborted) return
            checking = true
            try { await checkGuide() } catch { /* checkGuide aborts the worker */ }
            finally { checking = false }
          }, 5000)
        }
        if (observe) {
          const { observation, guide } = await observe()
          record.first_observation = observation
          options.record.first_observation = observation
          if (guide) {
            const config = JSON.parse(await readFile(gatewayConfigPath, 'utf8'))
            await writeFile(gatewayConfigPath, JSON.stringify({ ...config, first_observation: observation }), { mode: 0o600 })
            options.prompt = guide + '\n' + options.prompt
            clock.metrics.input.prompt_chars = options.prompt.length
            await this.saveRecord(dataRoot, record)
          }
        }
        workerSignal.throwIfAborted()
        clock.mark('worker_start')
        if (usePvGateway && !activity.native) activity.workerScratch = scratchDirectory
        return await this.runWorker(options)
      } finally {
        workerClosing = true
        clearInterval(monitor)
        activity.workerScratch = null
        if (clock.metrics.offsets_ms.worker_start != null) clock.mark('worker_end')
        await activity.drain()
        await receipts?.close()
      }
    }
    const runVerification = async (gatewayUrl, gatewayToken, validCommandIds, supportsGuard = false) => {
      const detectedTools = [...new Set(
        Object.values(record.preflight.snapshots || {}).flatMap(snap => [
          ...(Array.isArray(snap?.available_tools) ? snap.available_tools : []),
          ...Object.keys(snap?.tool_paths || {}),
          ...Object.keys(snap?.extra_cli_tools || {}),
        ]),
      )]
      if (environment.array) detectedTools.push(...ARRAY_BUILTINS)
      // An ordinary case learns from its frozen inputs. Legacy risk presets
      // must not silently supply the business-to-tool mapping.
      const kpBridge = ordinary && !record.knowledge_pack_dir ? {} : await activity.during('preparing',
        { message: '检索核验参考资料' }, () => buildKnowledgeContextForLiveVerification({
          ...(ordinary ? { presetProfiles: [] } : {}),
          dataRoot,
          packDir: record.knowledge_pack_dir,
          targets,
          environment,
          instructions: record.instructions,
          detectedTools,
        }))
      if (kpBridge.warning) {
        record.reference_warnings = [...(record.reference_warnings || []), kpBridge.warning]
      }

      if (teamGuide && usePvGateway && !supportsGuard) throw new Error('统一网关版本过旧，无法检查团队知识撤回')
      const uncovered = teamGuide ? targets.filter((_, i) => teamGuide.perTarget[i].length === 0) : targets
      if (ordinary && uncovered.length && (record.skill_library_id || (record.run_id && this.learnSkills))) {
        clock.mark('learning_start')
        try {
          generated = await activity.during('preparing', { message: '学习用例和工具的对应关系' }, () => prepareLiveSkills({
            record, dataRoot, cwd, targets: uncovered, environment, toolReferenceFiles, signal,
            learn: this.learnSkills, save: () => this.saveRecord(dataRoot, record),
          }))
          // The optional command builder is task-wide. It cannot be scoped to
          // only the uncovered targets like the individually rendered pages.
          if (teamGuide && generated?.script) {
            generated = { ...generated, script: undefined }
            record.skill_generation.script = { status: 'skipped' }
            record.reference_warnings.push('本批部分用例已绑定团队指南，未匹配的用例仅使用学习正文，不启用整批共享脚本。')
          }
        } catch (error) {
          signal.throwIfAborted()
          if (record.skill_library_id) throw error
          record.skill_generation = { status: 'skipped' }
          record.reference_warnings.push(`未生成可用的项目 Skill，将按原资料核验。${error.message}`)
        } finally {
          clock.mark('learning_end')
        }
      }
      signal.throwIfAborted()
      skillContext = await activity.during('preparing', { message: '核对用例与工具资料' }, () => buildLiveSkillContext({
        generated, ordinary, teamGuide,
        dataRoot, targets, environment, toolReferenceFiles, referenceItems,
        instructions: record.instructions, verifyId: record.id,
      }))
      if (skillContext) {
        record.reference_warnings.push(...skillContext.warnings)
        record.skill_context = sourceRows(skillContext.targets.map(({ target_key, skills, sources, scope }) => ({
          target_key, skills, scope, sources: sources.map(({ kind, location, line, sha256 }) => ({ kind, location, line, sha256 })),
        })))
      }
      signal.throwIfAborted()
      if (ordinary) {
        record.study_summary = studySummary(record, skillContext)
        await this.saveRecord(dataRoot, record)
      }
      // Keep frozen manual paths for targeted lookups, even on a cache hit.
      const manuals = ordinary && await liveSkillMaterials({ dataRoot, runId: record.run_id })
      // An empty source root is not a reference. Keep real snapshots available for gaps.
      const sourceRoot = ordinary && record.run_id && path.join(dataRoot, 'runs', record.run_id, 'inputs', 'source')
      const hasSource = sourceRoot && (await readdir(sourceRoot).catch(() => [])).length > 0
      const inputPayload = {
        ...(manuals ? { manual_files: manuals.files } : {}),
        verify_id: record.id,
        mode: record.mode,
        ...(record.skill_context ? { skill_context: record.skill_context.map(entry => ({
          ...entry, target_key: entry.execution_target_key || entry.target_key,
        })) } : {}),
        ...(hasSource ? { source_snapshot_root: sourceRoot } : {}),
        environment: buildInputEnvironmentPayload(environment),
        ...(record.task_hints ? { task_hints: record.task_hints } : {}),
        preflight: record.preflight,
        targets,
        ...(analysisContext ? { analysis_context: analysisContext } : {}),
        ...(Array.isArray(toolReferenceFiles) && toolReferenceFiles.length ? { tool_reference_files: toolReferenceFiles } : {}),
        ...(kpBridge.context ? { knowledge_catalog: kpBridge.context } : {}),
        ...(record.build_package?.request_id && { build_package: {
          ...record.build_package, usage: '仅用于核对构建来源。未确认设备部署，禁止自动安装或升级。'
        } }),
        marker_strings: record.marker_strings,
        points,
        profiles,
        instructions: record.instructions,
      }
      await writeFile(inputPath, `${JSON.stringify(inputPayload, null, 2)}\n`, 'utf8')
      const { inlineInput, skillPrompt, inputGuide, stats } = ordinary
        ? await buildExecutionInput({ inputPayload, inputPath, scratchDirectory, skillContext })
        : buildRiskExecutionInput(inputPayload, skillContext?.prompt)

      if (ordinary || environment.array || generated?.script) {
        const config = JSON.parse(await readFile(gatewayConfigPath, 'utf8'))
        if (ordinary) config.work_plan = true
        if (environment.array) config.has_array = true
        if (generated?.script) {
          const { name, source } = generated.script
          config.skill_script = { name, source }
        }
        await writeFile(gatewayConfigPath, JSON.stringify(config), { mode: 0o600 })
      }
      await writeFile(path.join(scratchDirectory, 'gateway-cli.txt'), gatewayCliHelp({
        configPath: gatewayConfigPath, unifiedGateway: usePvGateway, ordinary, script: generated?.script, hasArray: Boolean(environment.array),
      }), 'utf8')
      const prompt = buildVerificationPrompt({
        record,
        inputPath,
        outputPath,
        maxGatewayCalls: effectiveMaxCalls,
        hasKnowledgePack: Boolean(kpBridge.context),
        knowledgeContext: kpBridge.context,
        inlineInput, skillPrompt, inputGuide, script: generated?.script, unifiedGateway: usePvGateway,
      })
      clock.metrics.input = { ...stats, prompt_chars: prompt.length }
      const targetKeys = [...byKey.keys()]
      const requireNonZeroHits = record.mode === 'fault_injection' && Array.isArray(points) && points.length > 0
      const validation = { mode: record.mode, targets, targetKeys, verifyId: record.id, validCommandIds, requireNonZeroHits }
      workerSignal.throwIfAborted()
      record.execution_stage = 'running'
      record.progress = { stage: 'running', message: ordinary ? '正在按原用例核验' : '正在执行真机核验' }
      await this.saveRecord(dataRoot, record)
      engine = createBusinessEngine({
        record, environment, targets, skillContext, grants: this.readGrants, plans,
        requiredInput: !stats.inline_targets || !stats.inline_skill_chars ||
          Boolean(kpBridge.context || (generated && !record.skill_library_id) || (usePvGateway && !supportsGuard)),
      })
      const validate = candidate => validateVerificationResult(candidate, { ...validation, firstObservation: record.first_observation })
      const observe = () => engine.observe(async ({ target, command, target_key, step }) => {
        await showCaseProgress({ config: gatewayConfigPath, 'case-key': target_key, step })
        record.first_observation = { status: 'attempted', target_key, step }
        return callGateway('/exec', { target, command, case_key: target_key, step }, { url: gatewayUrl, token: gatewayToken }, { cancelled: workerSignal })
      })
      const verified = await runMonitoredWorker({
        record: ordinary ? { ...record, targets } : record,
        cwd,
        scratchDirectory,
        inputPath,
        outputPath,
        prompt,
        gatewayUrl,
        gatewayToken,
        gatewayConfigPath,
        cliPath: CLI_PATH,
        signal: workerSignal,
        validateOutput: validate,
        onSessionEvent: clock.event,
        onDisposal: (phase, failed) => {
          workerClosing = true
          clock.mark(phase === 'start' ? 'dispose_start' : 'dispose_end')
          if (failed) clock.metrics.dispose_failed = true
        },
        onStarted: async sessionInfo => {
          record.worker_session = sessionInfo
          await this.saveRecord(dataRoot, record)
        },
        onDiagnostics: async diag => {
          record.worker_diagnostics = diag
        },
      }, ordinary ? observe : null)
      workerSignal.throwIfAborted()
      if (teamGuide) await checkGuide()
      if (ordinary) validation.transcript = await this.readTranscript(dataRoot, record.id)
      const checked = validate(verified)
      if (!checked.ok) throw new Error(`核验结果校验失败：${checked.error}`)

      if (allowFeedback && kpBridge.packDir && Array.isArray(checked.value.card_feedback) && checked.value.card_feedback.length) {
        record.recorded_card_feedback = await recordLiveVerificationCardFeedback({
          dataRoot,
          packDir: kpBridge.packDir,
          sessionId: record.id,
          feedback: checked.value.card_feedback,
        })
      }

      record.summary = checked.value.summary
      workerResults = checked.value.items
      if (ordinary) record.case_results = sourceRows(workerResults)
      else record.draft_verdicts = checked.value.items
      record._pending_terminal_status = 'completed'
    }
    const beginCleanup = async () => {
      if (record.preflight?.ok) {
        clock.mark('cleanup_start')
        // Keep the last reported position across failure or cancellation.
        // It does not prove that this particular step failed.
        if (ordinary && record.failure_stage === 'running') await this.readCaseProgress(dataRoot, record.id, record)
        // A preflight probe can finish successfully after cancellation.
        record.status = 'running'
        record.execution_stage = 'cleanup'
        record.progress = { ...record.progress, stage: 'cleanup', message: '正在清理本次资源并核对环境' }
        await this.saveRecord(dataRoot, record).catch(() => {})
      }
    }
    // Both gateways run this after registered cleanups but before closing
    // the SSH sessions. Read only network state, once per relevant endpoint.
    const checkNetwork = async execute => {
      const scope = networkScope(environment.network, record.task_hints)
      if (!Object.keys(scope).length) return
      const before = record.preflight.snapshots
      const after = {}
      const ids = {}
      await Promise.all(Object.entries(scope).map(async ([target, { dorado }]) => {
        const baseline = before?.[target]
        if (!baseline || baseline.partial_read || (!baseline.port_map.length && !baseline.dorado_links)) return
        const command = buildStage0ProbeCommand({
          networkOnly: true,
          probeArrayPorts: target === 'array' && (!dorado || baseline.port_map.some(row => row.kind === 'array_port')),
          probeDoradoLinks: dorado,
        })
        try {
          const result = await activity.during('cleanup', { target, message: '复查组网端口' },
            () => execute(target, command))
          ids[target] = result.command_id
          if (result.success && !result.timed_out && result.stdout?.includes('---PANGEA_SNAP_END---')) {
            after[target] = parseStage0Snapshot(result.stdout, {
              sshIp: resolvedHosts[target]?.host || environment[target].ip,
              configuredMgmtIps: environment[target]?.protected?.mgmt_ips,
              configuredMgmtNics: baseline.mgmt_nics,
            })
          }
        } catch { /* Missing observations remain unknown. Other endpoints still count. */ }
      }))
      record.cleanup.network_check = {
        ...compareNetwork(scope, before, after, resolvePortSlotSpecs),
        before_command_ids: record.preflight.checks.filter(c => c.kind === 'ssh' && scope[c.target]).map(c => c.command_id),
        command_ids: Object.keys(scope).map(target => ids[target]).filter(Boolean),
      }
    }
    const finish = async () => {
      if (!record._pending_terminal_status) return
      if (clock.metrics.offsets_ms.cleanup_start != null) clock.mark('cleanup_end')
      record.status = record._pending_terminal_status
      delete record._pending_terminal_status
      // An entry point can report an offline process on stdout and still exit 0
      // during automatic recovery. Neither gateway can infer that from SSH.
      const arraySteps = record.cleanup?.steps?.filter(s => s.target === 'array' && s.ok && s.command_id) || []
      if (arraySteps.length) {
        const rows = await this.readTranscript(dataRoot, record.id).catch(() => [])
        const results = new Map(rows.filter(r => r.phase === 'cleanup').map(r => [r.command_id, r]))
        for (const step of arraySteps) {
          const row = results.get(step.command_id)
          const reason = row ? arrayBlockReason(row) : '清理回执不可读'
          if (!reason) continue
          step.ok = false
          step.error = reason
          record.cleanup.status = 'failed'
          const item = record.registered_cleanups.find(r => r.last_step?.command_id === step.command_id)
          if (item) Object.assign(item, { executed: false, succeeded: false, last_step: step })
        }
      }
      // A changed path needs review. Preserve the business outcome and the
      // actual result of each cleanup command, but don't claim restoration.
      const cleanupFailed = record.cleanup?.status === 'failed' || record.cleanup?.post_check?.pid_changed
        || record.cleanup?.post_check?.process_alive === false
      if (recoveryProblem(record.cleanup)) {
        if (cleanupFailed) record.failure_stage ??= 'cleanup'
        for (const item of record.case_results || record.draft_verdicts) item.cleanup_verified = false
      } else if (allowFeedback && record.status === 'completed' && skillContext && record.cleanup?.status === 'ok') {
        try {
          record.skill_learning = sourceRows(await saveLiveSkillLearning({
            dataRoot, verifyId: record.id, context: skillContext,
            verdicts: workerResults,
            transcript: await this.readTranscript(dataRoot, record.id),
          }))
        } catch (error) { record.reference_warnings.push(`经验未保存：${error.message}`) }
      }
      if (record.skill_generation?.status === 'learning') record.skill_generation.status = 'interrupted'
      if (record.skill_generation?.status === 'candidate') {
        record.skill_generation.status = 'unconfirmed'
        if (!signal.aborted && generated && record.status === 'completed' && record.cleanup?.status === 'ok'
          && record.skill_generation.reviewed && record.case_results?.length
          && record.case_results.every(r => r.cleanup_verified === true && r.evidence_command_ids.length
            && (r.business_outcome === 'met' || (r.business_outcome === 'not_met' && r.steps.length)))) {
          try {
            await publishLiveSkills(dataRoot, record.id, generated)
            record.skill_generation.status = 'saved'
          } catch (error) { record.reference_warnings.push(`本次学习未保存，已有资料保持不变。${error.message}`) }
        }
      }
      clock.mark('finished')
      if (ordinary) await archive()
      record.progress = { ...record.progress, stage: record.status, message: record.error || (ordinary ? '用例核验结束' : '真机核验结束') }
      await this.saveRecord(dataRoot, record)
    }

    if (signal.aborted) {
      onFailure(signal.reason)
      return finish()
    }
    if (usePvGateway) {
      const resolvedTopology = environmentToVerifyTopology(environment, resolvedHosts)
      // Runtime only. Probe directories are not an executable search path.
      if (resolvedTopology.nodes.array) resolvedTopology.nodes.array.ssh.exec_path_append = ARRAY_MCP_BIN
      let pvSession = null
      let lastCleanupCount = 0
      let seenCalls = 0
      try {
        pvSession = await pvLoaded.mod.startGatewaySession({
          // A failed or lost reply alone cannot exclude a delayed write.
          requireObservedEffect: true,
          sessionId: record.id,
          resolvedTopology,
          transcriptPath: tFile,
          gatewayConfigPath,
          maxCalls: effectiveMaxCalls,
          initialPhase: 'probe_readonly',
          actorPhaseLabel: 'worker',
          signal,
          isRequestIntakeClosed: () => workerClosing,
          onWorkerOperation,
          isDuplicateObservation: async body => {
            if (!engine?.duplicate(body)) return false
            await receipts?.drain()
            return engine.duplicate(body)
          },
          beforeWorkerRequest: () => teamGuide ? checkGuide() : undefined,
          onStateChange: async ({ phase, callsUsed, registeredCleanups }) => {
            // Older releases lack the intake check. Retain the pre-dispatch
            // guard for counted operations, including a close during drain.
            // The unified gateway calls us before dispatching exec, http,
            // interactive and bg-start, and *after* cleanup bookkeeping.
            const execution = callsUsed > seenCalls
            seenCalls = callsUsed
            if (execution && workerClosing) throw serviceError(endedMessage, 409)
            if (execution && record.execution_stage === 'running') clock.mark('first_request')
            await receipts?.drain()
            if (execution && workerClosing) throw serviceError(endedMessage, 409)
            workerSignal.throwIfAborted()
            record.gate_phase = phase
            record.gateway_calls_used = callsUsed
            record.registered_cleanups = registeredCleanups
            if (registeredCleanups.length !== lastCleanupCount) {
              lastCleanupCount = registeredCleanups.length
              await this.saveRecord(dataRoot, record)
            }
          },
        })

        activity.native = pvSession.supportsWorkerActivity === true
        signal.throwIfAborted()
        const preflight = await this.runPreflight({
          record,
          activity,
          environment,
          resolvedHosts,
          replaceFiles,
          execLogged: (t, cmd, opts = {}) => pvSession.execInternalSsh(t, cmd, {
            timeoutMs: opts.timeoutMs ?? 60_000,
            enforceSafety: opts.guard === true,
            safetyPhase: 'preflight',
            phaseLabel: opts.phase || 'preflight',
            execSignal: signal,
          }),
        })
        if (!await acceptPreflight(preflight)) return

        const { nodes: runtimeNodes, allMgmtIps } = buildRuntimeProtectionState(
          environment,
          resolvedHosts,
          preflight.snapshots || {},
        )
        for (const [target, rtNode] of Object.entries(runtimeNodes)) {
          const mergedMgmtIps = [...new Set([...rtNode.protected.mgmt_ips, ...allMgmtIps])]
          pvSession.applyRuntimeNodeProtection?.(target, {
            mgmt_nics: rtNode.protected.mgmt_nics,
            mgmt_ips: mergedMgmtIps,
            in_use_nics: rtNode.protected.in_use_nics,
            in_use_ips: rtNode.protected.in_use_ips,
            whitelisted_nics: rtNode.test_resources.data_nics,
            whitelisted_ips: rtNode.test_resources.data_ips,
          })
        }

        record.gate_phase = pvSession.getPhase()

        await runVerification(pvSession.gatewayUrl, pvSession.token, pvSession.validCommandIds, pvSession.supportsObservationGuard)
      } catch (error) {
        onFailure(error)
      } finally {
        if (pvSession) {
          if (record.preflight?.ok) {
            await beginCleanup()
            const cleanupReport = await activity.cleanup(record.registered_cleanups,
              () => pvSession.runCleanups({ onlyPending: true })).catch(error => ({
              status: 'failed', steps: [{ ok: false, error: error.message }],
            }))
            let postCheck = null
            if (record.preflight?.baseline?.process && environment.array) {
              try {
                const pidRes = await activity.during('cleanup', { target: 'array', message: '复查阵列进程' },
                  () => pvSession.execInternalSsh('array', buildPidLookupCommand(record.preflight.baseline.process), {
                    timeoutMs: 15_000,
                    enforceSafety: false,
                    safetyPhase: 'post_check',
                    phaseLabel: 'post_check',
                    execSignal: null,
                  }))
                const afterPids = parsePidList(pidRes.stdout)
                const afterPid = afterPids[0] || ''
                const baselinePid = record.preflight.baseline.pid || ''
                postCheck = {
                  baseline_pid: baselinePid,
                  after_pid: afterPid,
                  after_pids: afterPids,
                  pid_changed: Boolean(baselinePid && afterPids.length > 0 && !afterPids.includes(baselinePid)),
                  process_alive: afterPids.length > 0,
                  command_id: pidRes.command_id,
                }
              } catch {}
            }
            record.cleanup = { ...cleanupReport, post_check: postCheck }
            await checkNetwork((target, command) => pvSession.execInternalSsh(target, command, {
              timeoutMs: 10_000, enforceSafety: false, safetyPhase: 'post_check', phaseLabel: 'post_check', execSignal: null,
            }))
          }
          try { await pvSession.close({ runCleanups: false }) } catch (error) {
            record.reference_warnings.push(`网关关闭异常：${error.message}`)
          }
        }
        await finish()
      }
      return
    }

    let seq = 0
    const validCommandIds = new Set()
    const registeredCleanups = []
    const backgroundTargets = new Map()
    let { nodes: runtimeNodes, allMgmtIps } = buildRuntimeProtectionState(environment, resolvedHosts, {})
    const sshSessions = {}
    if (typeof this.ssh?.createSession === 'function') {
      if (resolvedHosts.host) sshSessions.host = this.ssh.createSession(resolvedHosts.host)
      if (resolvedHosts.array) sshSessions.array = this.ssh.createSession(resolvedHosts.array)
    }
    activity.native = true
    const output = new OutputArchive(tFile, onWorkerOperation)
    let transcriptChain = Promise.resolve()
    const appendTranscript = async (entry, result, capture) => {
      seq += 1
      const commandId = `cmd-${String(seq).padStart(4, '0')}`
      validCommandIds.add(commandId)
      const signed = { command_id: commandId, seq, at: new Date().toISOString(), ...entry }
      const stored = output.save(signed, result, capture)
      const writeOp = transcriptChain.then(async () => {
        await stored
        await appendFile(tFile, `${JSON.stringify(signed)}\n`, 'utf8')
      })
      transcriptChain = writeOp.catch(() => {})
      await writeOp
      trackReceipt(signed)
      return signed
    }

    const resolveAlias = target => {
      if (target === 'host') {
        if (!environment.host) throw serviceError('当前环境未配置测试主机（Host）连接')
        return environment.host_alias || endpointAlias(environment.id, 'host')
      }
      if (target === 'array') {
        if (!environment.array) throw serviceError('当前环境未配置存储阵列（Array）连接')
        return environment.array_alias || endpointAlias(environment.id, 'array')
      }
      throw serviceError('target 必须为 host 或 array')
    }

    const execLogged = async (target, command, { timeoutMs = 60_000, guard = true, phase = 'worker', execSignal = null, operation } = {}) => {
      const alias = resolveAlias(target)
      if (guard) {
        const check = checkDangerousCommand(command)
        if (check.blocked) {
          const signed = await appendTranscript({
            ...operation?.metadata, phase, target, kind: 'exec', command, blocked: true, exit_code: null,
            duration_ms: 0, stdout: '', stderr: '', error: check.reason,
          })
          return { ...signed, success: false }
        }
        const isoCheck = checkRuntimeNetworkIsolation(command, runtimeNodes[target], allMgmtIps)
        if (isoCheck.blocked) {
          const signed = await appendTranscript({
            ...operation?.metadata, phase, target, kind: 'exec', command, blocked: true, code: isoCheck.code, exit_code: null,
            duration_ms: 0, stdout: '', stderr: '', error: isoCheck.reason,
          })
          return { ...signed, success: false }
        }
      }
      const { capture, result: res } = await output.execute(operation, { phase, target, kind: 'exec', command },
        capture => this.ssh.exec(alias, command, timeoutMs, {
          arrayMcp: target === 'array', capture, guard: false,
          host: resolvedHosts[target] || null, session: sshSessions[target] || null, signal: execSignal,
        }), appendTranscript)
      const signed = await appendTranscript({
        ...operation?.metadata, phase, target, kind: 'exec', command, blocked: false,
        success: res.success, exit_code: res.exit_code, timed_out: Boolean(res.timed_out),
        duration_ms: res.duration_ms ?? 0,
        stdout: truncateOutput(res.stdout),
        stderr: truncateOutput(res.stderr),
        ...(res.error ? { error: res.error } : {}),
      }, res, capture)
      return { ...signed, success: res.success }
    }

    let gatewayServer = null
    try {
      // Stage 0: Host Pre-flight
      const preflight = await this.runPreflight({ record, activity, environment, resolvedHosts, replaceFiles, execLogged: (t, cmd, opts) => execLogged(t, cmd, { ...opts, execSignal: signal }) })
      if (!await acceptPreflight(preflight)) return

      const updatedProtection = buildRuntimeProtectionState(environment, resolvedHosts, preflight.snapshots || {})
      runtimeNodes = updatedProtection.nodes
      allMgmtIps = updatedProtection.allMgmtIps


      const token = randomBytes(32).toString('hex')
      let gatewayCalls = 0
      gatewayServer = createServer(async (req, res) => {
        let operation, response
        const respond = (code, payload) => {
          response = payload
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(`${JSON.stringify(payload)}\n`)
        }
        try {
          if (req.method !== 'POST') return respond(405, { error: 'method-not-allowed' })
          const auth = String(req.headers.authorization || '')
          if (!auth.startsWith('Bearer ') || !safeTokenEqual(auth.slice(7), token)) {
            return respond(401, { error: 'unauthorized' })
          }
          const body = await readBodyJson(req)
          if (workerClosing) return respond(409, { error: endedMessage })
          if (workerSignal.aborted) return respond(409, { error: record.environment_block?.reason || '核验已停止' })
          const route = new URL(req.url || '/', 'http://127.0.0.1').pathname
          if (teamGuide && route !== '/status') {
            await checkGuide()
            if (workerClosing) return respond(409, { error: endedMessage })
          }
          if (route === '/exec' && engine?.duplicate(body)) return respond(409, { error: '已有首读回执，请复用。新时点须指定对应的用例和步骤' })
          if (['/exec', '/bg-start', '/interactive'].includes(route)) {
            if (effectiveMaxCalls !== null && gatewayCalls >= effectiveMaxCalls) {
              return respond(429, { error: `已达到单次真机核验 SSH 网关调用上限（${effectiveMaxCalls} 次），请停止探测并立即根据已有真实证据写入结果文件收口` })
            }
            clock.mark('first_request')
            gatewayCalls += 1
            record.gateway_calls_used = gatewayCalls
          }
          if (['/exec', '/interactive', '/bg-start', '/bg-read', '/bg-stop'].includes(route)) {
            operation = onWorkerOperation(route, body)
          }
          if (route === '/exec') {
            const clampedTimeout = Math.min(Math.max(Number(body.timeout_ms) || 60_000, 1000), 180_000)
            const result = await execLogged(body.target, String(body.command || ''), { operation, timeoutMs: clampedTimeout, guard: true, phase: 'worker', execSignal: signal })
            stopForArray(result)
            return respond(result.blocked ? 403 : 200, result)
          }
          if (route === '/bg-start') {
            const alias = resolveAlias(body.target)
            const cmd = String(body.command || '')
            const check = checkDangerousCommand(cmd)
            if (check.blocked) {
              const signed = await appendTranscript({ ...operation.metadata, phase: 'worker', target: body.target, kind: 'bg-start', command: cmd, blocked: true, exit_code: null, duration_ms: 0, stdout: '', stderr: '', error: check.reason })
              return respond(403, signed)
            }
            const isoCheck = checkRuntimeNetworkIsolation(cmd, runtimeNodes[body.target], allMgmtIps)
            if (isoCheck.blocked) {
              const signed = await appendTranscript({ ...operation.metadata, phase: 'worker', target: body.target, kind: 'bg-start', command: cmd, blocked: true, code: isoCheck.code, exit_code: null, duration_ms: 0, stdout: '', stderr: '', error: isoCheck.reason })
              return respond(403, signed)
            }
            const { capture, result: job } = await output.execute(operation,
              { phase: 'worker', target: body.target, kind: 'bg-start', command: cmd },
              capture => this.ssh.start(alias, cmd, { capture, ownerId: record.id, guard: false, host: resolvedHosts[body.target] || null }), appendTranscript)
            if (job.job_id) backgroundTargets.set(job.job_id, body.target)
            const signed = await appendTranscript({ ...operation.metadata, phase: 'worker', target: body.target, kind: 'bg-start', command: cmd, job_id: job.job_id, blocked: false,
              success: !job.error, ...(job.error ? { error: job.error } : {}), exit_code: job.exit_code, duration_ms: 0,
              stdout: truncateOutput(job.stdout), stderr: truncateOutput(job.stderr) }, job, capture)
            return respond(200, { ...job, command_id: signed.command_id })
          }
          if (route === '/bg-read' || route === '/bg-stop') {
            const id = String(body.job_id || '')
            // Only the start receipt from this verification binds a job to a device.
            const target = backgroundTargets.get(id) || 'bg'
            const job = route === '/bg-read' ? await this.ssh.read(id, Number(body.wait_ms) || 0) : await this.ssh.stop(id)
            const signed = await appendTranscript({ ...operation.metadata, phase: 'worker', target, kind: route.slice(1), job_id: job.job_id, blocked: false,
              success: !job.error, ...(job.error ? { error: job.error } : {}), exit_code: job.exit_code, duration_ms: 0,
              stdout: truncateOutput(job.stdout), stderr: truncateOutput(job.stderr) }, job)
            return respond(200, { ...job, command_id: signed.command_id })
          }
          if (route === '/interactive') {
            const alias = resolveAlias(body.target)
            const exchanges = Array.isArray(body.exchanges) ? body.exchanges : []
            for (const ex of exchanges) {
              const check = checkDangerousCommand(ex?.send)
              if (check.blocked) {
                const signed = await appendTranscript({ ...operation.metadata, phase: 'worker', target: body.target, kind: 'interactive', command: String(ex?.send || ''), blocked: true, exit_code: null, duration_ms: 0, stdout: '', stderr: '', error: check.reason })
                return respond(403, signed)
              }
              const isoCheck = checkRuntimeNetworkIsolation(ex?.send, runtimeNodes[body.target], allMgmtIps)
              if (isoCheck.blocked) {
                const signed = await appendTranscript({ ...operation.metadata, phase: 'worker', target: body.target, kind: 'interactive', command: String(ex?.send || ''), blocked: true, code: isoCheck.code, exit_code: null, duration_ms: 0, stdout: '', stderr: '', error: isoCheck.reason })
                return respond(403, signed)
              }
            }
            const { capture, result: resInteractive } = await output.execute(operation,
              { phase: 'worker', target: body.target, kind: 'interactive' },
              capture => this.ssh.interactive(alias, exchanges, { capture, guard: false, host: resolvedHosts[body.target] || null,
                session: sshSessions[body.target] || null, signal }), appendTranscript)
            const signed = await appendTranscript({
              ...operation.metadata, phase: 'worker', target: body.target, kind: 'interactive',
              command: exchanges.map(e => e.send ?? '<wait>').join(' -> '),
              blocked: false, success: resInteractive.success, exit_code: resInteractive.exit_code,
              duration_ms: resInteractive.duration_ms ?? 0,
              stdout: truncateOutput(resInteractive.stdout),
              stderr: truncateOutput(resInteractive.stderr),
              ...(resInteractive.error ? { error: resInteractive.error } : {}),
            }, resInteractive, capture)
            return respond(200, { ...resInteractive, command_id: signed.command_id })
          }
          if (route === '/register-cleanup') {
            const rawItems = Array.isArray(body.items) ? body.items : [body]
            if (rawItems.length === 0) return respond(400, { error: 'items 不能为空' })
            const toAdd = []
            const now = new Date().toISOString()
            for (const raw of rawItems) {
              if (!raw || typeof raw !== 'object') return respond(400, { error: 'cleanup 项必须是对象' })
              resolveAlias(raw.target)
              if (raw.kind === 'noop') {
                const desc = String(raw.description ?? raw.desc ?? '').trim()
                if (!desc) return respond(400, { error: 'noop cleanup 必须提供 description/desc 说明原因' })
                toAdd.push({ kind: 'noop', target: raw.target, command: '', description: desc, registered_at: now })
                continue
              }
              const cmd = String(raw.command ?? raw.cmd ?? '').trim()
              if (!cmd) return respond(400, { error: 'command 不能为空' })
              const check = checkDangerousCommand(cmd)
              if (check.blocked) return respond(403, { blocked: true, error: check.reason })
              const isoCheck = checkRuntimeNetworkIsolation(cmd, runtimeNodes[raw.target], allMgmtIps)
              if (isoCheck.blocked) return respond(403, { blocked: true, code: isoCheck.code, error: isoCheck.reason })
              toAdd.push({
                kind: 'ssh',
                target: raw.target,
                command: cmd,
                description: String(raw.description ?? raw.desc ?? '').trim(),
                registered_at: now,
              })
            }
            registeredCleanups.push(...toAdd)
            record.registered_cleanups = [...registeredCleanups]
            await this.saveRecord(dataRoot, record)
            return respond(200, { ok: true, count: registeredCleanups.length })
          }
          return respond(404, { error: 'not-found' })
        } catch (error) {
          return respond(error.statusCode ?? 400, { error: error instanceof Error ? error.message : String(error) })
        } finally {
          operation?.finish(response)
        }
      })
      await new Promise((resolve, reject) => {
        gatewayServer.once('error', reject)
        gatewayServer.listen(0, '127.0.0.1', resolve)
      })
      const gatewayUrl = `http://127.0.0.1:${gatewayServer.address().port}`

      await writeFile(gatewayConfigPath, `${JSON.stringify({
        url: gatewayUrl,
        token,
        input_path: inputPath,
        output_path: outputPath,
        transcript_path: tFile,
      })}\n`, { encoding: 'utf8', mode: 0o600 })
      try { await chmod(gatewayConfigPath, 0o600) } catch {}

      await runVerification(gatewayUrl, token, validCommandIds)
    } catch (error) {
      onFailure(error)
    } finally {
      await beginCleanup()
      try { await unlink(gatewayConfigPath) } catch {}
      if (gatewayServer) {
        try { gatewayServer.closeAllConnections?.() } catch {}
        await new Promise(resolve => gatewayServer.close(() => resolve()))
      }
      // Host finally cleanup: dispose background SSH jobs + run registered cleanup + post-check baseline
      try { await this.ssh?.disposeOwner?.(record.id) } catch {}
      for (const id of output.unreadJobs()) {
        try {
          const job = await this.ssh.read(id)
          await appendTranscript({
            phase: 'cleanup', target: backgroundTargets.get(id) || 'bg', kind: 'bg-read', job_id: id,
            blocked: false, success: !job.error, exit_code: job.exit_code, duration_ms: 0,
            stdout: truncateOutput(job.stdout), stderr: truncateOutput(job.stderr),
          }, job)
        } catch { record.reference_warnings.push('后台任务清理时未能保存最后的回显。') }
      }
      if (record.preflight?.ok) {
        const cleanupReport = { status: 'ok', steps: [], post_check: null }
        for (const item of [...registeredCleanups].reverse()) {
          if (item.kind === 'noop') {
            cleanupReport.steps.push({ kind: 'noop', target: item.target, description: item.description, ok: true })
            continue
          }
          try {
            const res = await activity.cleanup([item],
              () => execLogged(item.target, item.command, { timeoutMs: 30_000, guard: true, phase: 'cleanup' }))
            cleanupReport.steps.push({ target: item.target, description: item.description, command_id: res.command_id, ok: res.success, exit_code: res.exit_code })
            if (!res.success) cleanupReport.status = 'failed'
          } catch (cleanupErr) {
            cleanupReport.steps.push({ target: item.target, description: item.description, ok: false, error: cleanupErr.message })
            cleanupReport.status = 'failed'
          }
        }
        if (record.preflight?.baseline?.process && environment.array) {
          try {
            const pidRes = await activity.during('cleanup', { target: 'array', message: '复查阵列进程' },
              () => execLogged('array', buildPidLookupCommand(record.preflight.baseline.process), { timeoutMs: 15_000, guard: false, phase: 'post_check' }))
            const afterPids = parsePidList(pidRes.stdout)
            const afterPid = afterPids[0] || ''
            const baselinePid = record.preflight.baseline.pid || ''
            cleanupReport.post_check = {
              baseline_pid: baselinePid,
              after_pid: afterPid,
              after_pids: afterPids,
              pid_changed: Boolean(baselinePid && afterPids.length > 0 && !afterPids.includes(baselinePid)),
              process_alive: afterPids.length > 0,
              command_id: pidRes.command_id,
            }
          } catch {}
        }
        record.cleanup = cleanupReport
        await checkNetwork((target, command) => execLogged(target, command, {
          timeoutMs: 10_000, guard: false, phase: 'post_check',
        }))
      }
      await transcriptChain
      await output.close()
      await finish()
      for (const session of Object.values(sshSessions)) {
        try { session?.close?.() } catch {}
      }
    }
  }

  async runPreflight({ record, environment, resolvedHosts = {}, replaceFiles = [], execLogged: execute, activity = new LiveActivity() }) {
    const execLogged = (target, command, options, message) =>
      activity.during('preflight', { target, message, checks: probeSummary(command) }, () => execute(target, command, options))
    const commandIds = []
    const checks = []
    const snapshots = {}
    const endpointsToCheck = [
      ...(environment.host ? ['host'] : []),
      ...(environment.array ? ['array'] : []),
    ]
    const slotHintText = [environment.service_topology || '', record.instructions || ''].filter(Boolean).join('\n')
    const hints = record.task_hints || {}
    const scope = networkScope(environment.network, hints)
    const hasSlot = parseSlotExpressions(slotHintText).length > 0
    const hasArraySlot = parseSlotExpressions(hints.array_port).length > 0
    const needsNetwork = hasSlot || /网口|业务口|端口|网卡|组网|挂载|\b(?:nas|xnet|ntt|nof|nfs|iscsi|nvme|port|nic)\b/i.test(
      JSON.stringify([record.instructions, record.targets?.map(t => [t.domain, t.title, t.verification_goal, t.steps])]),
    )
    const needsProcess = record.mode === 'fault_injection' && record.marker_strings?.length > 0
      && !record.target_process && !record.target_pid && !record.target_binary
    const probeSettled = await Promise.all(endpointsToCheck.map(async target => {
      try {
        const array = target === 'array'
        const resources = environment[target].test_resources || {}
        // Existing configured slots must be resolved for isolation. Task hints
        // never become trusted slot mappings or change allowed resources.
        const configuredSlots = Boolean(resources.port_slots?.length)
        const needsPort = needsNetwork && !(hints.array_ip || hints.array_port || resources.data_ips?.length || resources.data_nics?.length)
        const probeCmd = buildStage0ProbeCommand({
          extraTools: environment[target]?.probe_tools || [],
          probeArrayPorts: array && (configuredSlots || needsPort || (hasArraySlot && !hints.array_ip)
            || (scope.array && !scope.array.dorado)),
          probeDoradoLinks: array && scope.array?.dorado,
          probeHardware: configuredSlots || (hasSlot && !(array ? hints.array_port : hints.host_nic)),
          probeProcesses: array && needsProcess,
        })
        const res = await execLogged(target, probeCmd, { timeoutMs: 15_000, guard: false, phase: 'preflight' }, '检查连接与网络配置')
        return { target, res, error: null }
      } catch (error) {
        return { target, res: null, error }
      }
    }))
    for (const { target, res, error } of probeSettled) {
      if (error) {
        return {
          ok: false,
          error: `${target === 'array' ? '存储阵列' : '测试主机'} SSH 连接异常：${error.message}`,
          guidance: '请先在「环境管理」中点击“测试连接”确认直连可达。',
          checks,
          command_ids: commandIds,
          baseline: null,
        }
      }
      commandIds.push(res.command_id)
      const ok = res.success && /PANGEA_PREFLIGHT_OK/.test(res.stdout || '')
      checks.push({ kind: 'ssh', target, ok, command_id: res.command_id, detail: ok ? 'SSH 连通正常' : (res.error || res.stderr || `exit ${res.exit_code}`) })
      if (!ok) {
        return {
          ok: false,
          error: `${target === 'array' ? '存储阵列' : '测试主机'} SSH 连通预检失败：${res.error || res.stderr || `exit ${res.exit_code}`}`,
          guidance: '请检查目标 IP、端口、用户名、凭据及网络直连状态。',
          checks,
          command_ids: commandIds,
          baseline: null,
        }
      }
      const ep = environment[target]
      if (target === 'array') {
        const status = String(res.stdout || '').split(/\r?\n/).filter(s => s.startsWith('PORT_STATUS:'))
        for (const line of status) {
          const reason = arrayBlockReason({ target, command: 'anytest show port', stdout: line.slice(12) })
          if (reason) return { ok: false, error: reason, checks, command_ids: commandIds, baseline: null }
        }
      }
      const snap = parseStage0Snapshot(res.stdout, {
        sshIp: resolvedHosts?.[target]?.host || ep?.ip || '',
        configuredMgmtIps: ep?.protected?.mgmt_ips || [],
        configuredMgmtNics: ep?.protected?.mgmt_nics || [],
        dataIps: ep?.test_resources?.data_ips || [],
        dataNics: ep?.test_resources?.data_nics || [],
        portSlots: ep?.test_resources?.port_slots || [],
        slotHintText,
        requestedPort: target === 'array' ? hints.array_port : hints.host_nic,
        strictIsolation: ep?.protected?.strict_isolation === true,
      })
      if (snap) snapshots[target] = snap
    }

    const management = new BlockList()
    for (const ip of endpointsToCheck.flatMap(key => [
      environment[key].ip, resolvedHosts[key]?.host, ...(environment[key].protected?.mgmt_ips || []),
      ...(snapshots[key]?.mgmt_ips || []),
    ]).filter(Boolean).map(normalizeSnapIp)) {
      if (isIP(ip)) management.addAddress(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
    }
    if ([hints.host_ip, hints.array_ip].some(ip => ip && management.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4'))
        || Object.values(snapshots).some(snap => snap.requested_management_port)
        || (hints.host_nic && snapshots.host?.mgmt_nics.includes(normalizeNicName(hints.host_nic)))
        || (hints.array_port && snapshots.array?.mgmt_nics.includes(normalizeNicName(hints.array_port)))) {
      return { ok: false, error: '本次业务地址或端口与管理链路冲突，请更换业务参数', checks, command_ids: commandIds, snapshots, baseline: null }
    }

    const baseline = { process: record.target_process || '', pid: record.target_pid || '', binary_path: record.target_binary || '' }
    let ambiguousPids = []
    if (environment.array && !baseline.pid && baseline.process) {
      const pidCmd = buildPidLookupCommand(baseline.process)
      const pidRes = await execLogged('array', pidCmd, { timeoutMs: 15_000, guard: false, phase: 'preflight' }, '检查阵列目标进程')
      commandIds.push(pidRes.command_id)
      const pids = parsePidList(pidRes.stdout)
      if (!pids.length && pidRes.exit_code === 1 && !pidRes.timed_out && !pidRes.error && !pidRes.stderr?.trim()) {
        return { ok: false, error: '指定的阵列目标进程未运行，已停止核验', checks, command_ids: commandIds, snapshots, baseline }
      }
      if (pids.length === 1) baseline.pid = pids[0]
      else if (pids.length > 1) {
        ambiguousPids = pids
        baseline.candidate_pids = pids
      }
    } else if (environment.array && needsProcess) {
      const daemons = snapshots.array?.discovered_daemons || []
      if (daemons.length > 0) baseline.candidate_daemons = daemons
    }

    const warnings = []
    let missingMarkers = []
    if (record.mode === 'fault_injection' && record.marker_strings.length > 0) {
      if (!environment.array) {
        warnings.push('当前环境未配置存储阵列（Array）连接，已跳过 Stage-0 二进制标记核验并继续执行。')
      } else {
        let verifyTarget = baseline.binary_path
        if (!verifyTarget && !baseline.process && !baseline.pid) {
          const artifactNames = [...new Set(
            (replaceFiles || [])
              .map(item => String(item?.artifact || item?.target || '').trim().replace(/^.*\//, ''))
              .filter(n => /^[A-Za-z0-9._+-]+$/.test(n)),
          )]
          const firstMarker = record.marker_strings[0]
          const qMarker = shellSingleQuote(firstMarker)
          const nameFilter = artifactNames.length > 0
            ? artifactNames.map(shellSingleQuote).join(' ')
            : ''
          const discoverParts = [
            `_m=${qMarker}; _found=""`,
            ...(nameFilter ? [
              `for _an in ${nameFilter}; do _mp=$(grep -lF -- "/$_an" /proc/[0-9]*/maps 2>/dev/null | head -n 1); if [ -n "$_mp" ]; then _pid=\${_mp#/proc/}; _pid=\${_pid%/maps}; _fp=$(awk -v n="/$_an" 'index($6, n) {print $6; exit}' "$_mp" 2>/dev/null); _cm=""; [ -r "/proc/$_pid/comm" ] && read -r _cm < "/proc/$_pid/comm" 2>/dev/null || true; if [ -n "$_fp" ]; then printf 'FOUND:%s\\t%s\\t%s\\n' "$_pid" "$_cm" "$_fp"; _found=1; break; fi; fi; done`,
            ] : []),
            'if [ -z "$_found" ]; then for _p in /proc/[0-9]*; do [ -L "$_p/exe" ] || continue; _exe=$(readlink -f "$_p/exe" 2>/dev/null || true); [ -n "$_exe" ] || continue; case "$_exe" in /bin/*|/sbin/*|/usr/bin/bash|/usr/bin/dash|/usr/bin/sh|/usr/sbin/sshd*|/lib/systemd/*|/usr/lib/systemd/*) continue ;; esac; if grep -aFq -- "$_m" "$_exe" 2>/dev/null; then _pid=${_p#/proc/}; _cm=""; [ -r "$_p/comm" ] && read -r _cm < "$_p/comm" 2>/dev/null || true; printf \'FOUND:%s\\t%s\\t%s\\n\' "$_pid" "$_cm" "$_exe"; _found=1; break; fi; done; fi',
            'if [ -z "$_found" ]; then for _so in $(awk \'$6 ~ /\\.so(\\.|$)/ && $6 !~ /^\\/(usr\\/)?lib(64)?\\/(x86_64|aarch64|gnu|systemd|security|locale)/ {print $6}\' /proc/[0-9]*/maps 2>/dev/null | sort -u); do [ -r "$_so" ] || continue; if grep -aFq -- "$_m" "$_so" 2>/dev/null; then _mp=$(grep -lF -- "$_so" /proc/[0-9]*/maps 2>/dev/null | head -n 1); _pid=${_mp#/proc/}; _pid=${_pid%/maps}; _cm=""; [ -n "$_pid" ] && [ -r "/proc/$_pid/comm" ] && read -r _cm < "/proc/$_pid/comm" 2>/dev/null || true; printf \'FOUND:%s\\t%s\\t%s\\n\' "$_pid" "$_cm" "$_so"; break; fi; done; fi',
          ]
          const discRes = await execLogged('array', discoverParts.join('; '), { timeoutMs: 20_000, guard: false, phase: 'preflight' }, '定位阵列目标程序')
          commandIds.push(discRes.command_id)
          const foundLine = String(discRes.stdout || '').split(/\r?\n/).find(l => l.startsWith('FOUND:'))
          if (foundLine) {
            const [foundPid = '', foundComm = '', foundPath = ''] = foundLine.slice('FOUND:'.length).split('\t')
            if (foundPid.trim()) baseline.pid = foundPid.trim()
            if (foundComm.trim()) baseline.process = foundComm.trim()
            if (foundPath.trim()) verifyTarget = foundPath.trim()
            baseline.auto_discovered = true
          } else if ((snapshots.array?.discovered_daemons || []).length === 1) {
            const onlyDaemon = snapshots.array.discovered_daemons[0]
            baseline.process = onlyDaemon.name
            baseline.pid = onlyDaemon.pids?.[0] || ''
            baseline.auto_discovered = true
          }
        }
        if (!verifyTarget && ambiguousPids.length > 1) {
          warnings.push(`Stage-0 预检发现多个名为「${baseline.process}」的进程 PID（${ambiguousPids.join(', ')}），已跳过 /proc/<pid>/exe 自动验包并继续执行；如需精确验包可填写目标 PID 或二进制路径。`)
        } else {
          if (!verifyTarget && baseline.pid) verifyTarget = `/proc/${baseline.pid}/exe`
          if (!verifyTarget) {
            const absReplace = (replaceFiles || []).find(item => typeof item?.artifact === 'string' && item.artifact.startsWith('/'))
            if (absReplace) verifyTarget = absReplace.artifact
          }
          if (!verifyTarget) {
            warnings.push('Stage-0 预检未找到运行进程 PID 且未指定二进制路径，已跳过自动验包并继续执行。')
          } else {
            baseline.binary_path = verifyTarget
            let unreadableReason = ''
            if (record.marker_strings.length === 1) {
              const marker = record.marker_strings[0]
              const cmd = `grep -aFq -- ${shellSingleQuote(marker)} ${shellSingleQuote(verifyTarget)}`
              const res = await execLogged('array', cmd, { timeoutMs: 20_000, guard: false, phase: 'preflight' }, '检查打桩标记')
              commandIds.push(res.command_id)
              if (res.exit_code !== 0 && res.exit_code !== 1) {
                unreadableReason = (res.stderr || res.error || `grep exit ${res.exit_code}`).trim()
                checks.push({ kind: 'marker', target: 'array', marker, binary: verifyTarget, ok: false, command_id: res.command_id, detail: unreadableReason })
                warnings.push(`Stage-0 验包未能读取目标二进制 ${verifyTarget}（${unreadableReason}），已跳过自动验包并继续执行。`)
              } else {
                const ok = res.exit_code === 0
                checks.push({ kind: 'marker', target: 'array', marker, binary: verifyTarget, ok, command_id: res.command_id })
                if (!ok) missingMarkers.push(marker)
              }
            } else {
              const quotedMarkers = record.marker_strings.map(shellSingleQuote).join(' ')
              const quotedTarget = shellSingleQuote(verifyTarget)
              const cmd = `for m in ${quotedMarkers}; do if grep -aFq -- "$m" ${quotedTarget}; then printf 'OK:%s\\n' "$m"; else r=$?; if [ "$r" -gt 1 ]; then exit "$r"; fi; printf 'MISS:%s\\n' "$m"; fi; done`
              const res = await execLogged('array', cmd, { timeoutMs: 30_000, guard: false, phase: 'preflight' }, '检查打桩标记')
              commandIds.push(res.command_id)
              if (res.exit_code !== 0) {
                unreadableReason = (res.stderr || res.error || `grep exit ${res.exit_code}`).trim()
                checks.push({ kind: 'marker', target: 'array', marker: record.marker_strings[0], binary: verifyTarget, ok: false, command_id: res.command_id, detail: unreadableReason })
                warnings.push(`Stage-0 验包未能读取目标二进制 ${verifyTarget}（${unreadableReason}），已跳过自动验包并继续执行。`)
              } else {
                const statusByMarker = new Map()
                for (const line of String(res.stdout || '').split(/\r?\n/)) {
                  if (line.startsWith('OK:')) statusByMarker.set(line.slice(3), true)
                  else if (line.startsWith('MISS:')) statusByMarker.set(line.slice(5), false)
                }
                for (const marker of record.marker_strings) {
                  const ok = statusByMarker.get(marker) === true
                  checks.push({ kind: 'marker', target: 'array', marker, binary: verifyTarget, ok, command_id: res.command_id })
                  if (!ok) missingMarkers.push(marker)
                }
              }
            }
            if (!unreadableReason && missingMarkers.length > 0) {
              warnings.push(`Stage-0 提醒：主程序 ${verifyTarget} 未直接搜到 ${missingMarkers.length} 个打桩标记（${missingMarkers.join('、')}）；若桩位于动态库 .so / 内核模块 .ko 可忽略，否则请核对是否已烧入带桩包。`)
            }
          }
        }
      }
    }

    // The package digest belongs to an archive. A marker or the hash of one
    // file alone cannot identify that archive without a trusted build manifest.
    if (record.mode === 'fault_injection') {
      baseline.binary_identity = 'unverified'
      const binary = baseline.binary_path || (/^\d+$/.test(baseline.pid) ? '/proc/' + baseline.pid + '/exe' : '')
      if (environment.array && binary) {
        baseline.binary_path = binary
        baseline.binary_source = /^\/proc\/\d+\/exe$/.test(binary) ? 'process' : 'file'
        try {
          const result = await execLogged('array', 'sha256sum -- ' + shellSingleQuote(binary), { timeoutMs: 15_000, guard: false, phase: 'preflight' }, '核对程序摘要')
          commandIds.push(result.command_id)
          const digest = /^([a-f0-9]{64})\s/i.exec(result.stdout || '')
          if (result.success && digest) {
            baseline.binary_sha256 = digest[1].toLowerCase()
            baseline.binary_command_id = result.command_id
          }
        } catch (error) {
          if (error?.name === 'AbortError') throw error
        }
      }
      if (!baseline.binary_sha256) baseline.binary_digest_note = '运行文件未定位或设备无法读取摘要'
    }

    return {
      ok: true,
      checks,
      command_ids: commandIds,
      baseline,
      ...(Object.keys(snapshots).length ? { snapshots } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(missingMarkers.length ? { missing_markers: missingMarkers } : {}),
    }
  }

  async cancel({ dataRoot, verifyId }) {
    const key = `${path.resolve(dataRoot)}\0${verifyId}`
    const active = this.active.get(key)
    if (active) {
      active.controller.abort(new Error('用户已停止本次真机核验'))
      try { await active.done } catch {}
    }
    return await this.readRecord(dataRoot, verifyId)
  }

  confirm(input) {
    return this.serializeConfirmation(input, () => this.confirmRecord(input))
  }

  retrySync(input) {
    return this.serializeConfirmation(input, async () => {
      const { dataRoot, verifyId, syncRevision, faultInjectionService } = input
      const record = await this.readRecord(dataRoot, verifyId)
      if (record.id !== verifyId || !record.confirmed_at || !['confirmed', 'blocked'].includes(record.status)
        || !record.sync_requested || !record.sync_revision || !Array.isArray(record.pending_sync_targets)) {
        throw serviceError('此归档没有可补写的回填请求，请核对归档结论', 409)
      }
      if (syncRevision !== record.sync_revision) throw serviceError('归档结论已更新，请刷新后再补回填', 409)
      if (!record.pending_sync_targets.length) return record
      const normalized = await this.validateConfirmation(dataRoot, record, record.confirmed_verdicts, faultInjectionService)
      for (const item of normalized) {
        const saved = record.confirmed_verdicts.find(v => v.target_key === item.target_key)?.request_binding
        if (saved && JSON.stringify(saved) !== JSON.stringify(item.request_binding)) {
          throw serviceError('命中或业务实录已变化，请重新核对后再归档。', 409)
        }
      }
      return this.syncConfirmed(dataRoot, record, normalized, faultInjectionService, true)
    })
  }

  async serializeConfirmation(input, operation) {
    // Serialize read → sync → persist for a single verification. Different runs can proceed independently.
    const key = JSON.stringify([path.resolve(input.dataRoot), input.verifyId])
    const previous = this.confirmations.get(key) || Promise.resolve()
    const pending = previous.catch(() => {}).then(operation)
    this.confirmations.set(key, pending)
    try { return await pending } finally {
      if (this.confirmations.get(key) === pending) this.confirmations.delete(key)
    }
  }

  async confirmRecord({ dataRoot, verifyId, verdicts = [], sync_to_fault_injection: syncToFi = false, faultInjectionService = null }) {
    const record = await this.readRecord(dataRoot, verifyId)
    if (record.status === 'unreadable' || record.id !== verifyId) throw serviceError('核验记录不可读或标识不匹配', 400)
    if (record.mode === 'case') throw serviceError('普通用例自动保存结果，不能作为风险结论归档', 409)
    if (ACTIVE_STATUSES.has(record.status)) throw serviceError('核验仍在运行中，完成后再确认归档', 409)
    const normalized = await this.validateConfirmation(dataRoot, record, verdicts, faultInjectionService)
    record.confirmed_verdicts = normalized
    record.confirmed_at = new Date().toISOString()
    record.status = record.status === 'blocked' || record.preflight?.ok === false ? 'blocked' : 'confirmed'
    record.sync_revision = randomUUID()
    record.sync_requested = syncToFi === true && record.mode !== 'direct_risk'
    record.sync_warnings = []
    record.pending_sync_targets = record.sync_requested
      ? record.targets.filter(t => (t.source_fi_task_id || record.fault_injection_task_id)
        && (t.source_run_id || record.run_id)).map(t => t.target_key)
      : []
    // Persist the complete decision and intent before the first destination write.
    await this.saveRecord(dataRoot, record)
    if (!record.pending_sync_targets.length) return record
    return this.syncConfirmed(dataRoot, record, normalized, faultInjectionService)
  }

  async validateConfirmation(dataRoot, record, verdicts, faultInjectionService) {
    const verifyId = record.id
    if (!Array.isArray(verdicts) || !verdicts.length) throw serviceError('请至少提供一条确认结论')
    const preflightBlocked = record.status === 'blocked' || record.preflight?.ok === false
    if (preflightBlocked && verdicts.some(item => item?.verdict !== 'blocked')) {
      if (record.environment_block) throw serviceError('运行时环境已阻断，请保留阻断结论或恢复环境后重测', 400)
      throw serviceError(`预检已阻断（${record.preflight?.error || 'Stage-0 未通过'}），请保留环境阻断结论或修复环境后重测`, 400)
    }
    const targetKeys = (record.targets || []).map(target => target.target_key)
    if (!targetKeys.length) throw serviceError('核验记录缺少目标，无法确认归档', 400)
    // Re-read the host transcript. Command IDs are only unique within a session.
    const transcript = await this.readTranscript(dataRoot, verifyId)
    const receipts = new Map()
    for (const entry of transcript) {
      if (!entry.command_id || (entry.session_id != null && entry.session_id !== verifyId)) continue
      if (receipts.has(entry.command_id)) throw serviceError('实录中命令编号重复，无法确定证据归属', 400)
      receipts.set(entry.command_id, entry)
    }
    const checked = validateVerificationResult({ items: verdicts }, { targetKeys, validCommandIds: new Set(receipts.keys()) })
    if (!checked.ok) throw serviceError(checked.error, 400)
    const normalized = checked.value.items
    const targets = new Map(record.targets.map(t => [t.target_key, t]))
    const original = new Map(verdicts.map(v => [v.target_key.trim(), v]))
    const plans = new Map()
    const usedHits = new Map()
    for (const item of normalized) {
      if (item.verdict !== 'blocked' && !item.evidence_command_ids.some(id => !receipts.get(id).blocked)) {
        throw serviceError(`目标「${item.target_key}」仅引用了被阻断的命令，无法确认为实测结论`, 400)
      }
      if (item.verdict !== 'excluded') continue
      const target = targets.get(item.target_key)
      const key = target.case_key || target.target_key
      let pointIds = target.point_ids
      // Older records did not persist profiles. Read each source task at most
      // once per batch and never combine same-named cases across source runs.
      if (record.mode !== 'direct_risk' && !Array.isArray(pointIds)) {
        const run = target.source_run_id || record.run_id
        const task = target.source_fi_task_id || record.fault_injection_task_id
        if (run && task && faultInjectionService?.read) {
          const source = JSON.stringify([run, task])
          if (!plans.has(source)) plans.set(source, (await faultInjectionService.read(dataRoot, run, task)).result)
          pointIds = casePointIds(plans.get(source), key)
        }
        pointIds ??= casePointIds(record, key)
      }
      const exclusion = validateExclusion(record, item, original.get(item.target_key), receipts, pointIds, target)
      if (exclusion.error) throw serviceError('目标「' + item.target_key + '」' + exclusion.error, 400)
      if (exclusion.hitKey && usedHits.has(exclusion.hitKey)) {
        throw serviceError('目标「' + item.target_key + '」和「' + usedHits.get(exclusion.hitKey) + '」共用同一命中证据，请分别核对实录。', 400)
      }
      if (exclusion.hitKey) usedHits.set(exclusion.hitKey, item.target_key)
      Object.assign(item, exclusion.value)
    }
    return normalized
  }

  async syncConfirmed(dataRoot, record, normalized, faultInjectionService, retry = false) {
    const verifyId = record.id
    const pending = new Set(record.pending_sync_targets)
    const syncWarnings = []
    const syncedMap = record.synced_fi_verdicts && typeof record.synced_fi_verdicts === 'object' ? { ...record.synced_fi_verdicts } : {}

    const targetMetaByKey = new Map((record.targets || []).map(t => [t.target_key, t]))
    const binaryPath = record.preflight?.baseline?.binary_path || ''
    for (const item of normalized) {
      if (!pending.has(item.target_key)) continue
      const meta = targetMetaByKey.get(item.target_key)
      const fiTaskId = meta?.source_fi_task_id || record.fault_injection_task_id
      const targetRunId = meta?.source_run_id || record.run_id
      const fiCaseKey = meta?.case_key || item.target_key
      if (!fiTaskId || !targetRunId) continue
      const mappedResult = item.verdict === 'not_triggered'
        ? 'not_triggered'
        : item.verdict === 'blocked'
          ? 'not_run'
          : item.verdict === 'confirmed'
            ? 'failed'
            : 'passed'
      const executionStatus = item.verdict === 'blocked' ? 'not_run' : 'completed'
      const noteText = `[真机核验 ${record.id} · ${LIVE_VERDICT_LABELS[item.verdict]}] ${item.observed_behavior || item.notes || ''}${binaryPath ? ` (二进制: ${binaryPath})` : ''}${item.evidence_command_ids.length ? ` (证据: ${item.evidence_command_ids.join(', ')})` : ''}`.trim()
      const syncKey = `${targetRunId}\0${fiTaskId}\0${fiCaseKey}`
      const fingerprint = JSON.stringify([mappedResult, item.verdict, item.hits, noteText, item.business_command_id, item.hit_trace, item.request_binding])
      // The source marker can be stale if a later correction reached the task
      // but the verification record failed to save. Let the destination decide.
      try {
        if (!faultInjectionService) throw new Error('打桩服务暂不可用')
        await faultInjectionService.recordVerification(dataRoot, targetRunId, fiTaskId, {
          ...(record.fault_injection_build_id ? { build_id: record.fault_injection_build_id } : {}),
          verification: {
            case_key: fiCaseKey,
            result: mappedResult,
            execution_status: executionStatus,
            risk_verdict: item.verdict,
            hits: item.hits,
            notes: noteText,
          },
        }, {
          sourceVerifyId: verifyId, syncOnly: true, verifiedPackage: record.build_package, reviewedTrace: item.hit_trace, reviewedBinding: item.request_binding,
          previouslySynced: syncedMap[syncKey] === fingerprint,
          ...(retry ? { retryConfirmedAt: record.confirmed_at } : {}),
        })
        pending.delete(item.target_key)
        syncedMap[syncKey] = fingerprint
      } catch (syncError) {
        syncWarnings.push(`回写打桩任务 ${fiTaskId} (${fiCaseKey}) 失败：${syncError instanceof Error ? syncError.message : String(syncError)}`)
      }
    }
    record.pending_sync_targets = [...pending]
    record.synced_fi_verdicts = syncedMap
    record.sync_warnings = syncWarnings
    await this.saveRecord(dataRoot, record)
    return record
  }

  async dispose() {
    this.shutdown.abort(new Error('宿主正在关闭'))
    // Tasks finishing their first save inherit the aborted signal before they
    // enter active. Wait for registration, then for all final saves and cleanups.
    await Promise.allSettled([...this.preparing, ...this.startingCases.values()])
    await Promise.allSettled([...this.active.values()].map(item => item.done))
  }
}
