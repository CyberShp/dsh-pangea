import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { inspectNetMaster, normalizeSnapIp } from './array-nics.js'
import { physicalMac } from '../switch-discovery.js'
import { observedState } from '../dorado-discovery.js'

const validName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/
const deny = (reasonCode, reason) => ({ allowed: false, preselected: false, reasonCode, reason })
const accept = preselected => ({ allowed: true, preselected })

function address(value) {
  const ip = normalizeSnapIp(value).toLowerCase().split('%')[0]
  if (isIP(ip) === 6) return new URL('http://[' + ip + ']/').hostname
  return ip
}

function listedSlot(row, value) {
  const token = value.trim().toUpperCase()
  if (!row.slotPort) {
    // Do not infer a physical slot from a Linux NIC suffix.
    const match = /^SLOT\s*(\d+)\s+PORT\s*(\d+)$/.exec(token) || /^(\d+)槽(\d+)口$/.exec(token)
    return Boolean(match && match[1] === String(row.slot) && match[2] === String(row.devPort))
  }
  const [controller, slot, port] = row.slotPort.match(/^([A-D])(\d+)-(\d+)$/).slice(1)
  const number = 'ABCD'.indexOf(controller)
  return [row.slotPort, controller + '.IOM' + slot + '.P' + port, 'CTE' + number + '.IOM' + slot + '.P' + port,
    number + '控' + slot + '槽' + port + '口', controller + '控' + slot + '槽' + port + '口'].includes(token)
}

// The management exclusion propagates down to the physical port. Explicit
// data permissions do not propagate down from VLAN or bond devices.
function access(row, endpoint, interfaces, management, paired) {
  const name = row.nic || row.name
  const protectedIps = [endpoint.ip, ...(endpoint.protected?.mgmt_ips || [])].map(address)
  const protectedNics = new Set([management, ...(endpoint.protected?.mgmt_nics || [])].filter(Boolean))
  const names = new Set([name])
  const physicalIps = []
  for (const current of names) {
    if (protectedNics.has(current)) return deny('protected', '管理路径或受保护网口不参与探测')
    for (const item of interfaces) {
      if (item.parent === current || item.lower === current) names.add(item.name)
      if (item.name !== current) continue
      const ips = (item.ips || []).map(address)
      if (ips.some(ip => protectedIps.includes(ip))) return deny('protected', '该口承载受保护管理地址')
      if (current === name) physicalIps.push(...ips)
    }
  }
  const { data_ips = [], data_nics = [], port_slots = [] } = endpoint.test_resources || {}
  const listed = data_nics.includes(name) || port_slots.some(slot => listedSlot(row, slot)) ||
    data_ips.some(ip => isIP(normalizeSnapIp(ip)) && physicalIps.includes(address(ip)))
  if (!listed && (endpoint.protected?.strict_isolation || data_ips.length || data_nics.length || port_slots.length)) {
    return deny('protected', '该物理口不在允许测试范围内，请核对设备核验设置')
  }
  // A historical pair's whitelist does not authorize preselection in a new
  // topology. Without a standalone whitelist the user must choose each port.
  return accept(listed && !paired)
}

function inspect(device, port, row, scan, profile, env) {
  if (scan?.failedAt) return deny('failed', '本轮采集失败，请重新采集')
  if (!scan?.collectedAt || !row) return deny('manual', '缺少物理口采集信息')
  if (row.collectedAt !== scan.collectedAt) return deny('stale', '本轮未采到该口')
  const host = device.kind === 'host'
  const state = host ? row.link : observedState(row.linkStatus)
  if (state === 'empty') return deny('empty', '阵列显示空口')
  if (state === 'down' || port.link === 'down') return deny('down', '物理口 Link Down')
  if (state !== 'up' || port.link !== 'up') return deny('unknown', '物理口状态未确认')
  if (host && (scan.system?.virtual || row.kind !== 'physical' || row.wwpn || row.parent || row.vlan)) {
    return deny('logical', '仅独立以太网物理口可发送标记')
  }
  if (host && row.lldpIssue) return deny('lldp', row.lldpIssue === 'multiple'
    ? '同一物理口有多个邻居，请先核对 LLDP' : 'LLDP 邻居记录不完整，请重新采集')
  if (host && row.lldpNeighbor) return deny('lldp', '已有 LLDP 邻居，需先核对邻居身份')
  if (row.bond || row.lacp) return deny('bond', '聚合成员请通过双向 LACP 核对物理口')
  if (!host && (!/^[A-D]\d+-\d+$/.test(row.slotPort) || !profile ||
      (scan.controllers && !scan.controllers.includes(profile.controller)))) return deny('controller', '未确认所属控制器的登录连接')
  const endpoint = env?.[device.kind]
  if (!endpoint?.ip || endpoint.legacy_alias || endpoint.ip !== profile?.ip ||
      (device.connectionIds && !device.connectionIds.includes(profile.id)) ||
      (device.address && (host ? device.address !== profile.ip : !scan.profiles.some(p => p.ip === device.address)))) {
    return deny('bound', '采集来源与设备连接不一致，请检查绑定')
  }
  const name = host ? row.name : row.nic
  if (!name || !validName.test(name) || (!host && !row.portId)) return deny('mapping', '未取得唯一物理网卡名或端口编号')
  const duplicates = device.ports.some(p => {
    if (p === port) return false
    const other = host ? p.hostObserved : p.observed
    if (other?.collectedAt !== scan.collectedAt) return false
    return host ? other.name === name : other.slotPort?.[0] === profile.controller &&
      (other.slotPort === row.slotPort || other.nic === name)
  })
  if (duplicates) return deny('conflict', '采集记录中的物理网卡或端口重复，请重新采集')
  return access(row, endpoint, host ? [row, ...(scan.logical || [])] : [], '', Boolean(env.host && env.array))
}

// Only a non-secret, stable digest crosses the API. A fresh collection of the
// same port must not invalidate a selection solely because its timestamp moved.
export function probePolicy(snapshot, environments) {
  const records = new Map()
  for (const env of environments) records.set(env.id, records.has(env.id) ? null : env)
  const policy = {}
  for (const d of snapshot.devices) {
    if (d.kind !== 'host' && d.kind !== 'array') continue
    const host = d.kind === 'host'
    const scan = host ? d.hostDiscovery : d.discovery
    for (const p of d.ports) {
      const row = host ? p.hostObserved : p.observed
      const profile = host ? scan?.profile : scan?.profiles?.find(r => r.controller && r.controller === row?.slotPort?.[0])
      const env = records.get(profile?.id)
      const endpoint = env?.[d.kind]
      const decision = inspect(d, p, row, scan, profile, env)
      const identity = [d.kind, d.id, p.id, profile?.id, profile?.ip, profile?.controller,
        snapshot.bindingRevisions?.[d.kind + ':' + profile?.id], env?.updated_at,
        endpoint?.ip, endpoint?.port, endpoint?.username, endpoint?.protected, endpoint?.test_resources,
        row?.name, row?.bdf, row?.devPort, row?.portName, row?.slot, row?.currentMac, row?.permanentMac,
        row?.nic, row?.mac, row?.slotPort, row?.portId, row?.bond, row?.vrf]
      const revision = createHash('sha256').update(JSON.stringify(identity)).digest('hex')
      policy[d.id + '/' + p.id] = { ...decision, revision }
    }
  }
  return policy
}

// Fixed, read-only query on the already pinned SSH connection. No user data
// is interpolated into the shell and none of this output is returned to the UI.
export const managementCommand = [
  'set -f; set -- $SSH_CONNECTION; set +f',
  '[ "$#" = 4 ] || exit 44',
  'route=$(ip -o route get "$1" 2>/dev/null) || exit 44',
  'printf "PROBE_ROUTE %s\\nPROBE_SSH %s\\n" "$route" "$3"',
  'ip -o addr show || exit 44',
  inspectNetMaster,
  'for dev in /sys/class/net/*; do',
  '  for lower in "$dev"/lower_*; do',
  '    [ -L "$lower" ] || continue',
  '    printf "PROBE_LOWER %s %s\\n" "${dev##*/}" "${lower##*/lower_}"',
  '  done',
  '  [ -d "$dev/device" ] && [ ! -e "$dev/device/physfn" ] || continue',
  '  net_master "$dev"',
  '  [ "$_kind" = none ] || [ "$_kind" = vrf ] || continue',
  '  read -r up < "$dev/carrier" 2>/dev/null && [ "$up" = 1 ] || continue',
  '  read -r mac < "$dev/address" || continue',
  '  if [ "$_kind" = vrf ]; then',
  '    printf "PROBE_VRF %s %s %s\\n" "${dev##*/}" "$mac" "$_master"',
  '  else',
  '    printf "PROBE_PHY %s %s\\n" "${dev##*/}" "$mac"',
  '  fi',
  'done',
  'printf "PROBE_END\\n"',
].join('\n')

export function livePortAccess(stdout, endpoint, { array = false } = {}) {
  const rows = [], physical = new Map(), vrfs = new Map()
  let management, ssh
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith('PROBE_ROUTE ')) management = /\bdev\s+(\S+)/.exec(line)?.[1]
    if (line.startsWith('PROBE_SSH ')) ssh = line.slice(10).trim()
    const [, name, lower] = /^PROBE_LOWER (\S+) (\S+)$/.exec(line) || []
    if (name && lower) rows.push({ name, lower })
    const match = /^\d+:\s+([^\s@]+)(?:@\S+)?\s+inet6?\s+([^\s/]+)/.exec(line)
    if (match) rows.push({ name: match[1], ips: [match[2]] })
    const actual = /^PROBE_PHY (\S+) (\S+)$/.exec(line)
    if (actual) physical.set(actual[1], physicalMac(actual[2]))
    // A VRF member is eligible only on the array receive path. Retain the
    // upper relation even when the kernel does not expose a lower_* link.
    const member = array && /^PROBE_VRF (\S+) (\S+) (\S+)$/.exec(line)
    if (member && validName.test(member[3])) {
      physical.set(member[1], physicalMac(member[2]))
      vrfs.set(member[1], member[3])
      rows.push({ name: member[3], lower: member[1] })
    }
  }
  return row => {
    if (!management || !validName.test(management) || !isIP(ssh) || !stdout.trimEnd().endsWith('PROBE_END')) {
      return deny('protected', '无法确认 SSH 管理路径')
    }
    const name = row.nic || row.name
    const mac = physicalMac(row.currentMac || row.mac)
    if (!physical.has(name) || vrfs.get(name) !== row.vrf || (mac && physical.get(name) !== mac)) {
      return deny('mapping', '在线物理口或网卡身份已变更')
    }
    const protectedIps = [...(endpoint.protected?.mgmt_ips || []), ssh]
    return access(row, { ...endpoint, protected: { ...endpoint.protected, mgmt_ips: protectedIps } }, rows, management)
  }
}
