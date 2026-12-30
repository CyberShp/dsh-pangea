import { physicalMac } from '../switch-discovery.js'
import { isIP } from 'node:net'
import { endpointAlias } from './environment.js'
import { lacpCommand, parseLacp } from './lacp.js'

// One fixed read-only SSH request. Keep the original ip/NIC records usable
// even without optional tools, DMI access, a PCI bus, or a loaded driver.
export const hostInventoryCommand = `LC_ALL=C; export LC_ALL
ip -o -d link show || ip -o link show || echo NO_LINK
ip -o addr show || echo NO_ADDR
{
  read -r node < /proc/sys/kernel/hostname && printf 'HOSTNAME\\t%s\\n' "$node"
  for key in sys_vendor product_name product_version; do
    read -r value < "/sys/class/dmi/id/$key" && printf 'DMI\\t%s\\t%s\\n' "$key" "$value"
  done
  systemd-detect-virt --vm --quiet && echo VM
  dmidecode -t 1,9,41 | awk '
    /^Handle / { label = "" }
    /^[[:space:]]*Manufacturer: / { sub(/^[^:]*: /, ""); print "DMI\\tsys_vendor\\t" $0 }
    /^[[:space:]]*Product Name: / { sub(/^[^:]*: /, ""); print "DMI\\tproduct_name\\t" $0 }
    /^[[:space:]]*Version: / { sub(/^[^:]*: /, ""); print "DMI\\tproduct_version\\t" $0 }
    /^[[:space:]]*(Reference )?Designation: / {
      type = /Reference/ ? "ONBOARD" : "SLOT"; sub(/^[^:]*: /, ""); label = $0
    }
    /^[[:space:]]*Bus Address: / && label { print type "\\t" $NF "\\t" label }'
  for d in /sys/bus/pci/slots/*; do
    read -r addr < "$d/address" && printf 'SLOT\\t%s\\t%s\\n' "$addr" "\${d##*/}"
  done
  for d in /sys/bus/pci/devices/*; do
    read -r class < "$d/class" || continue
    case "$class" in 0x02*|0x0c04*) ;; *) continue ;; esac
    if [ -L "$d/physfn" ]; then printf 'VF\\t%s\\n' "\${d##*/}"; continue; fi
    driver=$(readlink "$d/driver")
    vendor=; device=
    read -r vendor < "$d/vendor"
    read -r device < "$d/device"
    printf 'PCI\\t%s\\t%s\\t%s\\t%s:%s\\n' "\${d##*/}" "$class" "\${driver##*/}" "\${vendor#0x}" "\${device#0x}"
  done
  lspci -D -vmm -nn | awk 'BEGIN { RS="" } /Class:[^\\n]*\\[(02..|0c04)\\]/ { print $0 "\\n" }'
  for d in /sys/class/net/*; do
    [ -e "$d" ] || continue
    nic=\${d##*/}; kind=physical; speed=; carrier=
    if [ -d "/sys/devices/virtual/net/$nic" ] || [ -L "$d/device/physfn" ]; then kind=virtual; fi
    [ -d "$d/bonding" ] && kind=bond
    read -r speed < "$d/speed"
    read -r carrier < "$d/carrier"
    printf 'NIC %s %s %s %s\\n' "$nic" "$kind" "\${speed:--}" "\${carrier:--}"
    [ "$kind" = physical ] || continue
    path=$(readlink -f "$d/device")
    driver=$(readlink "$d/device/driver")
    port=; number=
    read -r port < "$d/phys_port_name"
    read -r number < "$d/dev_port"
    mac=$(ethtool -P "$nic")
    printf 'NET\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$nic" "$path" "\${driver##*/}" "$port" "$number" "\${mac##* }"
  done
  for d in /sys/class/fc_host/host*; do
    read -r wwpn < "$d/port_name" || continue
    path=$(readlink -f "$d")
    state=; speed=
    read -r state < "$d/port_state"
    read -r speed < "$d/speed"
    printf 'FC\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "\${d##*/}" "$path" "$wwpn" "$state" "$speed"
  done
  ${lacpCommand}
  if entries=$(ip -o neigh show); then
    printf '%s\\n' "$entries" | awk '$2 == "dev" && $4 == "lladdr" { $1="NEIGH"; print }'
  fi
  if command -v lldpcli >/dev/null && command -v timeout >/dev/null; then
    if peers=$(timeout -k 1 1 lldpcli -f keyvalue show neighbors hidden); then
      printf '%s\\n' "$peers" | awk '/^lldp\\..+\\.(via|chassis\\.(mac|name|local|ifname|ip)|port\\.(ifname|mac|local|ifalias|descr|ttl))=/'
    fi
  fi
} 2>/dev/null
exit 0`

function failure(message, statusCode = 502) {
  return Object.assign(new Error(message), { statusCode })
}

const address = /^[a-f\d]{4}:[a-f\d]{2}:[a-f\d]{2}\.[0-7]$/i
const macPattern = /^(?:[a-f\d]{2}:){5}[a-f\d]{2}$/i

function slotLabel(raw = '') {
  const value = raw.trim()
  if (/^(?:unknown|none|n\/a|-)?$/i.test(value)) return ''
  const number = /^(?:PCI[- ]?e?[\s_-]*)?(?:slot[\s_:-]*)?(\d+)$/i.exec(value)
  if (number) return 'SLOT ' + Number(number[1])
  const mezz = /^(OCP|Flex\s*IO)[\s_-]*(?:slot[\s_:-]*)?(\d+)$/i.exec(value)
  return mezz ? (/^ocp$/i.test(mezz[1]) ? 'OCP ' : 'FlexIO ') + Number(mezz[2]) : value
}

// The slot belongs to a PCI device, not the function ordinal. Never turn a
// bus-only placeholder, a NIC name or a BDF suffix into a panel position.
function parseHardware(lines) {
  const dmi = {}, pci = new Map(), slots = new Map(), vfs = new Set(), net = new Map(), fc = []
  const parents = new Map()
  function pciEndpoint(path) {
    const chain = path?.toLowerCase().split('/').filter(part => address.test(part)) || []
    const bdf = chain.pop()
    if (bdf && chain.length) parents.set(bdf, chain.reverse())
    return bdf
  }
  let hostname = ''
  let virtual = false
  for (const line of lines) {
    const fields = line.split('\t')
    const [tag, key = '', value = ''] = fields
    const bdf = key.toLowerCase()
    if (tag === 'HOSTNAME' && /^[a-z0-9_.-]{1,253}$/i.test(key)) hostname = key
    if (tag === 'VM') virtual = true
    if (tag === 'DMI' && ['sys_vendor', 'product_name', 'product_version'].includes(key)) dmi[key] ||= value.trim()
    if (tag === 'VF') vfs.add(bdf)
    if ((tag === 'SLOT' || tag === 'ONBOARD') && address.test(bdf.includes('.') ? bdf : bdf + '.0')) {
      const device = tag === 'ONBOARD' ? bdf : bdf.split('.')[0]
      const slot = slotLabel(value)
      if (slot && !slots.has(device)) slots.set(device, slot)
    }
    if (tag === 'PCI' && address.test(bdf)) {
      const [, , , driver = '', id = ''] = fields
      const model = /^[a-f\d]{4}:[a-f\d]{4}$/i.test(id) ? id : ''
      pci.set(bdf, { driver, model, fc: /^0x0c04/i.test(value) })
    }
    if (tag === 'NET') {
      const [, name, path, driver, portName, devPort, mac] = fields
      const bdf = pciEndpoint(path)
      if (/^(?:virtio_net|vmxnet3|xen_netfront|hv_netvsc)$/.test(driver)) virtual = true
      net.set(name, {
        ...(address.test(bdf) && { bdf: bdf.toLowerCase() }),
        ...(driver && { driver }), ...(portName && { portName }),
        ...(/^\d+$/.test(devPort) && { devPort: Number(devPort) }),
        ...(macPattern.test(mac) && { permanentMac: mac.toLowerCase() }),
      })
    }
    if (tag === 'FC') fc.push(fields)
  }
  // -vmm uses blank-line-separated records. SDevice may identify the board
  // more precisely than Device, which often only identifies the chipset.
  for (const block of lines.join('\n').split(/\n\s*\n/)) {
    const fields = Object.fromEntries([...block.matchAll(/^(Slot|Class|Device|SDevice|PhySlot):\s+(.+)$/gm)].map(m => [m[1], m[2].trim()]))
    const bdf = fields.Slot?.toLowerCase()
    if (!address.test(bdf) || !/\[(?:02..|0c04)\]/i.test(fields.Class)) continue
    const card = pci.get(bdf) || { fc: /\[0c04\]/i.test(fields.Class) }
    const model = [fields.SDevice, fields.Device].find(s => s && !/^(?:device|unknown device)\b/i.test(s))
    if (model) card.model = model.replace(/\s+\[[a-f\d]{4}\]$/i, '')
    if (fields.PhySlot) card.slot = slotLabel(fields.PhySlot)
    pci.set(bdf, card)
  }
  const { sys_vendor: vendor = '', product_name: product = '', product_version: version = '' } = dmi
  virtual ||= /\b(?:KVM|QEMU|VMware|VirtualBox|Virtual Machine|OpenStack|HVM domU|Xen|Bochs|bhyve)\b/i.test(vendor + ' ' + product)
  const system = { vendor, product, version, virtual, ...(hostname && { hostname }) }
  function describe(bdf) {
    if (!bdf) return {}
    const { driver, model, slot } = pci.get(bdf) || {}
    // A PCIe switch on the card can leave the physical slot on an upstream
    // bridge. Use the closest explicitly numbered ancestor of this endpoint.
    const location = !virtual && (slots.get(bdf) || slots.get(bdf.split('.')[0]) || slot ||
      parents.get(bdf)?.map(parent => slots.get(parent.split('.')[0])).find(Boolean))
    return { bdf, ...(driver && { driver }), ...(model && { model }), ...(location && { slot: location }) }
  }
  function nic(name, details) {
    const data = net.get(name) || {}
    const mac = data.permanentMac || /\bpermaddr\s+(\S+)/.exec(details)?.[1]
    const currentMac = physicalMac(/\blink\/ether\s+(\S+)/.exec(details)?.[1])
    const info = { ...describe(data.bdf), ...data, ...(currentMac && { currentMac }) }
    if (macPattern.test(mac) && !/^(?:00:){5}00$|^(?:ff:){5}ff$/i.test(mac)) info.permanentMac = mac.toLowerCase()
    else delete info.permanentMac
    if (vfs.has(data.bdf) || /^(?:c\d+)?(?:p\d+)?(?:pf|vf|sf)\d+/i.test(data.portName)) info.kind = 'virtual'
    return info
  }
  function appendFc(interfaces) {
    for (const [, name, path, raw, state, speed] of fc) {
      // NPIV vports and FCoE links are not extra physical FC sockets.
      const bdf = pciEndpoint(path)
      const wwpn = raw?.toLowerCase().replace(/^0x/, '')
      if (!bdf || vfs.has(bdf) || pci.get(bdf)?.fc === false || /\/(?:vport-|net\/|virtual\/)/.test(path) ||
        !/^[a-f\d]{16}$/.test(wwpn) || /^(?:0{16}|f{16})$/.test(wwpn)) continue
      const rate = /^(\d+)\s*Gbit/i.exec(speed)?.[1]
      const link = /^online$/i.test(state) ? 'up' : /^(?:linkdown|offline|disabled|error)$/i.test(state) ? 'down' : 'unknown'
      interfaces.push({ name, kind: 'physical', link, speedMbps: Number(rate) * 1000 || null,
        ips: [], bond: '', vlan: '', parent: '', ...describe(bdf), wwpn: '0x' + wwpn })
    }
  }
  function remainingCards(interfaces) {
    const inUse = new Set(interfaces.map(row => row.bdf))
    return virtual ? [] : [...pci.keys()].filter(bdf => !inUse.has(bdf) && !vfs.has(bdf)).map(describe)
  }
  return { system, nic, appendFc, remainingCards }
}

// Query the existing lldpd cache only. "hidden" includes neighbors that
// smart filtering would otherwise conceal. Never pick one of several rows.
function cachedNeighbors(lines) {
  const byNic = new Map()
  for (const line of lines) {
    const match = /^lldp\.([^\s=]+)\.(via|chassis\.(?:mac|name|local|ifname|ip)|port\.(?:ifname|mac|local|ifalias|descr|ttl))=(.*)$/.exec(line)
    if (!match) continue
    const [, nic, key, raw] = match
    if (key === 'via') {
      byNic.set(nic, byNic.has(nic) ? { issue: 'multiple' }
        : raw.trim() === 'LLDP' ? {} : { issue: 'incomplete' })
      continue
    }
    const row = byNic.get(nic)
    if (row?.issue) continue
    if (!row) {
      // A partial neighbor row must not trigger the ARP fallback either.
      byNic.set(nic, { issue: 'incomplete' })
      continue
    }
    const value = raw.trim()
    if (key === 'port.ttl') {
      if (!/^[1-9]\d*$/.test(value)) row.issue = 'incomplete'
      continue
    }
    const field = key === 'chassis.name' ? 'systemName' : key === 'port.descr' ? 'portDescription'
      : key.startsWith('chassis.') ? 'chassisId' : 'portId'
    if (field in row || value.length > 255 || /[\x00-\x1f\x7f]/.test(value)) row.issue = 'incomplete'
    else row[field] = key.endsWith('.mac') ? physicalMac(value) : value
  }
  return byNic
}

// ARP and IPv6 ND share one cache. Discard IPs on the host. A single
// reachable MAC can be paired with a physical port in a direct-only plan.
function neighborMacs(lines) {
  const byNic = new Map()
  for (const line of lines) {
    const match = /^(\S+)\s+dev\s+(\S+)\s+lladdr\s+(\S+)\s+(.+)$/.exec(line.trim())
    if (!match) continue
    const [, target, nic, raw, flags] = match
    if (target !== 'NEIGH' && !isIP(target)) continue
    const mac = physicalMac(raw)
    if (!mac || /\b(?:static|proxy|extern_learn|extern_valid|managed)\b/i.test(flags)) continue
    const state = /\b(REACHABLE|STALE|DELAY|PROBE)$/.exec(flags)?.[1]
    if (!state) continue
    const prior = byNic.get(nic)
    if (prior === null || prior && prior.mac !== mac) byNic.set(nic, null)
    else byNic.set(nic, { mac, reachable: prior?.reachable || state === 'REACHABLE' })
  }
  return byNic
}

export function parseHostInventory(stdout) {
  const links = new Map(), hardware = new Map(), addresses = new Map(), warnings = []
  const lines = String(stdout || '').split(/\r?\n/)
  const metadata = parseHardware(lines)
  const neighbors = cachedNeighbors(lines)
  const macs = neighborMacs(lines)
  const members = parseLacp(stdout)
  for (const raw of lines) {
    const line = raw.trim()
    if (line === 'NO_LINK') warnings.push('未能读取接口上下层关系，仅使用系统设备记录。')
    if (line === 'NO_ADDR') warnings.push('未能读取主机 IP。')
    const hw = /^NIC (\S+) (physical|virtual|bond) (-?\d+|-) ([01]|-)$/.exec(line)
    if (hw) {
      const rate = Number(hw[3])
      hardware.set(hw[1], { kind: hw[2], speedMbps: rate > 0 && rate < 4294967295 ? rate : null, carrier: hw[4] })
      continue
    }
    const ip = /^\d+:\s+([^\s@]+)(?:@\S+)?\s+inet6?\s+([^\s/]+)/.exec(line)
    if (ip && isIP(ip[2])) {
      if (!addresses.has(ip[1])) addresses.set(ip[1], new Set())
      addresses.get(ip[1]).add(ip[2])
      continue
    }
    const link = /^\d+:\s+([^\s@:]+)(?:@([^\s:]+))?:\s*<([^>]*)>(.*)$/.exec(line)
    if (!link || link[1] === 'lo') continue
    const [, name, parent, flags, details] = link
    const vlan = /\bvlan\s+(?:protocol\s+\S+\s+)?id\s+(\d+)\b/.exec(details)?.[1] || ''
    const master = /\bmaster\s+(\S+)/.exec(details)?.[1] || ''
    links.set(name, { name, master, parent: parent || '', vlan, flags: flags.split(','), details })
  }
  // Minimal Linux images may lack iproute2. Keep sysfs ports available
  // without inferring any missing upper/lower interface relationships.
  if (lines.includes('NO_LINK')) for (const name of hardware.keys()) {
    if (name !== 'lo' && !links.has(name)) links.set(name, { name, vlan: '', parent: '', flags: [], details: '' })
  }
  const interfaces = []
  for (const { name, master, parent, vlan, flags, details } of links.values()) {
    const hw = hardware.get(name)
    const kind = vlan ? 'vlan' : hw?.kind || (/\bbond mode\b/.test(details) ? 'bond'
      : /\b(?:veth|dummy|bridge|tun|vxlan|macvlan)\b/.test(details) ? 'virtual' : 'physical')
    const bond = master && (hardware.get(master)?.kind === 'bond' || /\bbond_slave\b/.test(details)
      || /\bbond mode\b/.test(links.get(master)?.details)) ? master : ''
    const link = hw?.carrier === '1' ? 'up' : hw?.carrier === '0' ? 'down'
      : flags.includes('LOWER_UP') ? 'up' : flags.includes('NO-CARRIER') || /\bstate DOWN\b/.test(details) ? 'down' : 'unknown'
    const row = { name, kind, link, speedMbps: hw?.speedMbps || null,
      ips: [...(addresses.get(name) || [])], bond, vlan, parent, ...(kind === 'physical' && metadata.nic(name, details)) }
    const peer = neighbors.get(name)
    if (!metadata.system.virtual && row.kind === 'physical' && hw?.kind === 'physical' && link !== 'down') {
      if (peer) {
        if (peer.issue || !peer.chassisId || !peer.portId) {
          row.lldpIssue = peer.issue || 'incomplete'
          // A single valid chassis announcement missing the port may
          // constrain passive candidates. It never permits an active probe.
          if (!peer.issue && peer.chassisId && !peer.portId) {
            row.lldpChassis = { chassisId: peer.chassisId, systemName: peer.systemName || '' }
          }
        }
        else row.lldpNeighbor = { systemName: '', portDescription: '', ...peer }
      }
      const lacp = members.get(name)
      if (lacp && lacp.bond === bond && link === 'up' && !parent) row.lacp = lacp
      const hint = macs.get(name)
      if (hint?.reachable && (!peer || row.lldpChassis) && link === 'up' && !master && !parent && flags.length &&
          !flags.includes('MASTER') && !flags.includes('SLAVE') && !/\b(?:bond_slave|bridge_slave)\b/.test(details)) {
        row.neighborMac = hint.mac
      }
    }
    interfaces.push(row)
  }
  metadata.appendFc(interfaces)
  const cards = metadata.remainingCards(interfaces)
  if (!interfaces.length && !cards.length) throw failure('未识别到主机网卡，请检查 Linux 的 ip 命令回显。')
  return { interfaces, system: metadata.system, cards, warnings }
}

export async function withHostSession({ profile, environments, ssh, liveVerification, signal }, activity, run) {
  if (!profile?.id || !profile.ip || Object.keys(profile).some(k => k !== 'id' && k !== 'ip')) {
    throw failure('请选择已保存的主机连接。', 400)
  }
  const env = (await environments.list()).find(e => e.id === profile.id)
  const endpoint = env?.host
  const changed = () => failure('主机连接已变更，请重新选择管理连接。', 409)
  if (!endpoint?.ip || endpoint.ip !== profile.ip || endpoint.legacy_alias) throw changed()
  const alias = endpointAlias(env.id, 'host')
  const owner = Symbol(activity)
  const locks = liveVerification.acquireLocks({ id: env.id, name: env.name, host: endpoint }, owner, activity)
  try {
    signal?.throwIfAborted()
    const host = await ssh.resolve(alias).catch(() => null)
    if (!host) throw failure('无法读取主机 SSH 连接，请检查管理连接。')
    if (host.host !== endpoint.ip || host.port !== endpoint.port || host.user !== endpoint.username) throw changed()
    signal?.throwIfAborted()
    return await run(alias, host, owner)
  } finally {
    liveVerification.releaseLocks(locks, owner)
  }
}

export async function collectHost(options) {
  const { ssh, signal, progress } = options
  return withHostSession(options, '主机网卡采集', async (alias, host) => {
    progress?.('collect', '读取主机型号、PCI 插槽、物理网口和邻居缓存')
    const res = await ssh.exec(alias, hostInventoryCommand, 15000, { host, guard: true, signal }).catch(() => null)
    signal?.throwIfAborted()
    if (res?.timed_out) throw failure('主机网卡采集超时。', 504)
    if (!res?.success) throw failure('主机网卡采集失败，请检查 SSH 连接和 Linux 的 ip 命令。')
    const inventory = parseHostInventory(res.stdout)
    const ports = inventory.interfaces.filter(nic => nic.kind === 'physical')
    progress?.('collect', '识别 ' + ports.length + ' 个物理口，' + ports.filter(p => p.link === 'up').length + ' 个 Link Up')
    return { ...inventory, collectedAt: new Date().toISOString() }
  })
}
