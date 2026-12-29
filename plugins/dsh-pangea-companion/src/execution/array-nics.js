import { physicalMac } from '../switch-discovery.js'

export function normalizeNicName(raw) {
  return String(raw || '').trim().replace(/:$/, '').replace(/@.*$/, '')
}

export function normalizeSnapIp(raw) {
  let ip = String(raw || '').trim().replace(/\/\d+$/, '')
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip)) ip = ip.slice(7)
  return ip
}

export function isIgnoredIp(raw) {
  const ip = normalizeSnapIp(raw)
  if (!ip) return true
  const lower = ip.toLowerCase()
  return lower.startsWith('127.') || lower === '::1' || lower.startsWith('fe80:')
}

export function normalizeControllerId(raw) {
  const s = String(raw ?? '').trim().toUpperCase()
  if (!s) return ''
  if (/^\d+$/.test(s)) return String(Number(s))
  const code = s.charCodeAt(0)
  if (s.length === 1 && code >= 65 && code <= 72) return String(code - 65)
  return s.toLowerCase()
}

// Physical names must match exactly. Never strip a VLAN or master suffix.
export function isPhysicalNicName(nic) {
  return typeof nic === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,14}$/.test(nic) &&
    !/^(?:lo$|null$|none$|unknown$|undefined$|bond|vlan|veth|virbr|br\d|team|tun\d|tap\d|dummy|vxlan)/i.test(nic)
}

// Shared with Stage-0 verification. The latter also accepts logical IDs and
// unqualified ports for display. Those cannot identify a physical interface.
export function parseArrayPortLine(rawBody, physical = false) {
  const text = String(rawBody || '').trim()
  if (!text) return null
  const kv = {}
  for (const m of text.matchAll(/\b(id|port_?id|logical_port|nic|dev|ip|ips|state|link|ctrl|slot|port)=([^\s,;|]+)/gi)) {
    const key = m[1].toLowerCase()
    if (physical && kv[key] && kv[key] !== m[2]) return null
    kv[key] = m[2]
  }
  let logicalId = kv.id || kv.port_id || kv.logical_port || ''
  let ctrl = kv.ctrl ? normalizeControllerId(kv.ctrl) : ''
  let slot = kv.slot !== undefined ? String(Number(kv.slot)) : ''
  let port = kv.port !== undefined ? String(Number(kv.port)) : ''

  const full = /(?<![\w.])(?:CTE\d+\.(?=[A-D]\.))?(?:(?:CTE|CT|ENG|SP|CTRL_?|CONTROLLER_?|(?=[A-D]))([0-9A-D])\.)?(?:(?:IOM|HBA|ETH|SLOT|MOD)(\d+)\.)?P(\d+)\b(?!\.\w)/i
  const short = /(?<![\w.-])([A-D])(\d+)-(\d+)(?=$|[\s,;|])/i
  const address = full.exec(text) || short.exec(text)
  if (address) {
    if (physical && ((ctrl && address[1] && ctrl !== normalizeControllerId(address[1])) ||
        (slot && address[2] && slot !== String(Number(address[2]))) ||
        (port && port !== String(Number(address[3]))))) return null
    if (physical) {
      const rest = text.replace(address[0], ' ')
      if (short.test(rest) || full.test(rest)) return null
    }
    logicalId ||= address[0].toUpperCase()
    ctrl ||= normalizeControllerId(address[1])
    if (!slot && address[2] !== undefined) slot = String(Number(address[2]))
    if (!port) port = String(Number(address[3]))
  }
  if (!logicalId && slot !== '' && port !== '') {
    logicalId = ctrl !== '' ? `CTE${ctrl}.IOM${slot}.P${port}` : `IOM${slot}.P${port}`
  }
  if (physical) {
    // Do not use a fallback logical port name as the kernel device. In
    // particular, eth0.100 and eth0@bond0 must never be shortened to eth0.
    const bare = text.split(/[\s,;|]+/).filter(s => /^(?:eth|ens|enp|eno)[\w-]*\d[\w-]*$/i.test(s))
    const candidates = new Set([kv.nic, kv.dev, ...bare].filter(Boolean))
    if (candidates.size !== 1) return null
    const [nic] = candidates
    if (!isPhysicalNicName(nic)) return null
    const portId = kv.portid || kv.port_id
    return { controller: ctrl, slot, port, nic, portId: portId === address?.[0] ? undefined : portId }
  }
  if (!logicalId) return null

  const nicMatch = kv.nic || kv.dev || (/\b((?:eth|ens|enp|eno|bond)\w+)\b/i.exec(text)?.[1] ?? '')
  const stateMatch = kv.state || kv.link || (/\b(LINK_UP|LINK_DOWN|UP|DOWN|ONLINE|OFFLINE)\b/i.exec(text)?.[1] ?? '')
  const ips = []
  if (kv.ip || kv.ips) {
    for (const part of String(kv.ip || kv.ips).split(',')) {
      const clean = normalizeSnapIp(part)
      if (!isIgnoredIp(clean)) ips.push(clean)
    }
  }
  for (const ipMatch of text.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g)) {
    const clean = normalizeSnapIp(ipMatch[0])
    if (!isIgnoredIp(clean) && !ips.includes(clean)) ips.push(clean)
  }

  return {
    id: logicalId,
    kind: 'array_port',
    logical_port: logicalId,
    nic: normalizeNicName(nicMatch) || logicalId,
    controller: ctrl,
    slot,
    port,
    bdf: '',
    state: stateMatch ? stateMatch.toUpperCase() : '',
    ips,
  }
}

// A master symlink also exists for VRFs and bridges. Query VRF types once
// per scan and require a real VRF table, including on older iproute2 builds
// that ignore the type filter. An unreadable master is never an independent NIC.
export const inspectNetMaster = `_vrfs=$(ip -d link show type vrf 2>/dev/null | awk '
  /^[0-9]+:/ { dev=$2; sub(/[:@].*$/, "", dev) }
  $1 == "vrf" && $2 == "table" && $3 ~ /^[0-9]+$/ && dev != "" { print dev }
')
net_master() {
  _master=-
  _kind=none
  [ -L "$1/master" ] || return 0
  _kind=unknown
  _master=$(readlink "$1/master") || { _master=unknown; return 0; }
  _master=\${_master##*/}
  if [ -d "$1/master/bonding" ] || [ -d "$1/bonding_slave" ]; then
    _kind=bond
  elif [ -d "$1/master" ] && printf '%s\\n' "$_vrfs" | grep -Fxq -- "$_master"; then
    _kind=vrf
  fi
}`

// One read on the owner controller. A member's current MAC can be inherited
// from its bond, so keep master membership even when the LACP table is empty.
export const arrayNetdevCommand = `if [ -d /sys/class/net ]; then
  ${inspectNetMaster}
  printf 'ARRAY_NETDEV_LIST\\n'
  for _path in /sys/class/net/*; do
    [ -e "$_path/device" ] && [ ! -e "$_path/device/physfn" ] || continue
    net_master "$_path"
    read -r _mac 2>/dev/null < "$_path/address" || _mac=-
    printf 'ARRAY_NETDEV\\t%s\\t%s\\t%s\\t%s\\n' "\${_path##*/}" "$_mac" "$_master" "$_kind"
  done
fi`

// Read all interfaces once, including link-down ports. Keep the fallback
// separate from the physical device list used by Stage 0 and direct probes.
// Only send names and link-layer addresses over the SSH channel.
const ifconfigCommand = `if _interfaces=$(PATH="$PATH:/usr/sbin:/sbin" LC_ALL=C ifconfig -a 2>/dev/null); then
  printf '%s\\n' "$_interfaces" | awk '
    function emit(mac) {
      if (dev != "" && mac ~ /^[[:xdigit:]:-]+$/)
        printf "ARRAY_IFCONFIG\\t%s\\t%s\\n",dev,mac
    }
    { sub(/\\r$/, "") }
    /^[^[:space:]]/ {
      dev=$1
      sub(/:$/, "", dev)
      if (dev !~ /^[a-zA-Z][a-zA-Z0-9_-]*$/ || length(dev)>15) dev=""
      for (i=2; i<NF; i++) if (tolower($i)=="hwaddr") emit($(i+1))
      next
    }
    tolower($1)=="ether" { emit($2) }
  ' 2>/dev/null || :
fi`

export const arrayNicsCommand = `if _rows=$(anytest show port 2>/dev/null); then
  printf '%s\\n' "$_rows"
else
  printf 'ARRAY_PORT_ERROR\\t%s\\n' "$?"
fi
${arrayNetdevCommand}
${ifconfigCommand}`

function unique(index, key, value) {
  if (key) index.set(key, index.has(key) && index.get(key) !== value ? null : value)
}

// Device names, PortIds and PCI addresses can all repeat on the other
// controller. Only a current controller-local slot may get a counter source.
export function arrayNicInventory(controller, ports, stdout) {
  const ctrl = normalizeControllerId(controller)
  const local = ports.filter(p => p.controller === controller && !p.positionOnly)
  const byId = new Map(local.map(p => [p.portId.toLowerCase(), p.slotPort]))
  const locations = new Map(local.map(p => [p.slotPort, p]))
  const explicit = new Map(), physical = new Map(), masters = new Map(), macs = new Map()
  const ifconfig = new Map(), interfacesByMac = new Map()
  const vrfs = new Map(), uncertain = new Set()
  let sysfs = false, replied = false, recognized = false, failure = ''
  for (const line of String(stdout || '').split(/\r?\n/)) {
    if (line === 'ARRAY_NETDEV_LIST') { sysfs = true; continue }
    if (/^ARRAY_PORT_ERROR\t\d+$/.test(line)) {
      failure = line === 'ARRAY_PORT_ERROR\t127' ? 'unsupported' : 'failed'
      continue
    }
    if (line.startsWith('ARRAY_IFCONFIG\t')) {
      const [, nic, raw] = line.split('\t')
      const mac = physicalMac(raw)
      if (mac) {
        // A logical interface can share a physical address. Count that
        // ambiguity even though it can never supply a physical NIC name.
        unique(interfacesByMac, mac, nic)
        if (isPhysicalNicName(nic) && !/^(?:vrf|bridge|docker|ovs)/i.test(nic)) unique(ifconfig, nic, mac)
      }
      continue
    }
    if (line.startsWith('ARRAY_NETDEV\t')) {
      const [, nic, raw, master, kind] = line.split('\t')
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,14}$/.test(nic)) continue
      const mac = physicalMac(raw)
      physical.set(nic, mac)
      unique(macs, mac, nic)
      if (master === '-' && (!kind || kind === 'none')) continue
      if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/.test(master || '')) uncertain.add(nic)
      else if (kind === 'bond') unique(masters, nic, master)
      else if (kind === 'vrf') unique(vrfs, nic, master)
      else uncertain.add(nic)
      continue
    }
    if (line.startsWith('LACP\t')) {
      const member = /^LACP\t([\w.-]{1,15})\t\s*Slave Interface:\s*([\w.-]{1,15})\s*$/.exec(line)
      if (member) {
        const [, bond, nic] = member
        unique(masters, nic, bond)
      }
      continue
    }
    if (line.trim()) replied = true
    const parsed = parseArrayPortLine(line, true)
    if (parsed) recognized = true
    if (parsed?.controller !== ctrl) continue
    const { slot, port, nic, portId } = parsed
    const key = portId && byId.get(portId.toLowerCase())
    const location = slot === '' && port === '' ? key : controller + slot + '-' + port
    if (locations.has(location)) unique(explicit, location, portId && key !== location ? null : nic)
  }
  for (const [nic, bond] of masters) if (!bond || vrfs.has(nic)) uncertain.add(nic)
  for (const [nic, vrf] of vrfs) if (!vrf) uncertain.add(nic)
  const owners = new Map(), nics = new Map(), mapping = new Map()
  const bonded = new Set([...masters.keys()].map(nic => physical.get(nic)).filter(Boolean))
  const fallback = failure || (replied && !recognized ? 'format' : 'unknown')
  for (const p of local) {
    const slot = p.slotPort
    const direct = explicit.get(slot)
    const mac = physicalMac(p.mac)
    const byMac = macs.get(mac)
    // Other firmware uses Name for a display label. Only an exact match
    // in this controller's sysfs inventory supplies physical evidence.
    const named = physical.has(p.nicCandidate) ? p.nicCandidate : undefined
    const nic = direct ?? named ?? byMac
    const current = physical.get(nic)
    if (direct === null || (direct && named && direct !== named) ||
        ((direct || named) && mac && current && mac !== current && !masters.has(nic)) ||
        (byMac && byMac !== nic && !masters.has(nic) && !masters.has(byMac))) {
      // A conflicting claim cannot make another slot look like the sole owner.
      if (direct) owners.set(direct, null)
      if (named) owners.set(named, null)
      mapping.set(slot, 'conflict')
    } else if (uncertain.has(nic)) {
      mapping.set(slot, 'master')
    } else if (!direct && !named && (masters.has(nic) || (byMac === null && bonded.has(mac)))) {
      mapping.set(slot, 'bond')
    } else if (!nic) {
      mapping.set(slot, byMac === null ? 'duplicate' : sysfs && p.nicCandidate ? 'missing' : fallback)
    } else if (sysfs && !physical.has(nic)) {
      mapping.set(slot, 'missing')
    } else {
      unique(owners, nic, slot)
      mapping.set(slot, direct || named ? 'ambiguous' : 'duplicate')
    }
  }
  for (const [nic, slot] of owners) {
    if (!slot) continue
    nics.set(slot, nic)
    const named = locations.get(slot).nicCandidate === nic
    mapping.set(slot, explicit.has(slot) ? 'explicit' : named ? 'sysshowport' : 'mac')
  }
  // Match only after the normal mapping is complete. An ifconfig row can
  // supply a missing address, never establish ownership of a socket itself.
  const ifconfigMacs = new Map()
  if (ifconfig.size) {
    const slotsByName = new Map(), slotsByMac = new Map()
    for (const p of local) {
      unique(slotsByName, p.nicCandidate, p.slotPort)
      unique(slotsByName, explicit.get(p.slotPort), p.slotPort)
      unique(slotsByMac, physicalMac(p.mac), p.slotPort)
    }
    for (const p of local) {
      const slot = p.slotPort
      const nic = nics.get(slot) || p.nicCandidate
      const mac = ifconfig.get(nic)
      if (!mac || physical.get(nic) || masters.has(nic) || uncertain.has(nic)) continue
      if (slotsByName.get(nic) !== slot || interfacesByMac.get(mac) !== nic || macs.has(mac)) continue
      if (explicit.has(slot) && explicit.get(slot) !== nic) continue
      if (p.nicCandidate && p.nicCandidate !== nic && ifconfig.has(p.nicCandidate)) continue
      if (slotsByMac.has(mac) && slotsByMac.get(mac) !== slot) continue
      if (p.mac && physicalMac(p.mac) !== mac) continue
      if (physical.has(nic)) {
        if (nics.get(slot) !== nic) continue
        physical.set(nic, mac)
      }
      // Without sysfs this is display-only. Do not put such addresses in
      // the physical index, even when Name and the controller agree.
      ifconfigMacs.set(slot, mac)
    }
  }
  const sharedMacs = [...macs].filter(([, owner]) => owner === null).map(([mac]) => mac)
  return { nics, masters, vrfs, physical, mapping, sharedMacs, ifconfigMacs }
}

export function mapArrayNics(controller, ports, stdout) {
  return arrayNicInventory(controller, ports, stdout).nics
}
