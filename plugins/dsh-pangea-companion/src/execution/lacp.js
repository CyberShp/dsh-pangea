import { physicalMac } from '../switch-discovery.js'

// Share the same read-only fragment between the Linux and array inventories.
// A missing proc file or kernel without per-slave PDU details is normal.
export const lacpCommand = `for lacp_file in /proc/net/bonding/*; do
  [ -r "$lacp_file" ] || continue
  awk -v bond="\${lacp_file##*/}" '
    /^[[:space:]]*(Bonding Mode|MII Status|Aggregator ID|Slave Interface|details (actor|partner) lacp pdu|system mac address|port number|port state):/ {
      print "LACP\\t" bond "\\t" $0
    }' "$lacp_file" 2>/dev/null || :
done`

const interfaceName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/
const validPort = n => Number.isInteger(n) && n > 0 && n <= 65535

export function normalizeLacp(data) {
  if (typeof data?.bond !== 'string' || !interfaceName.test(data.bond)) return
  const { bond, actorPort, partnerPort } = data
  const actorSystem = physicalMac(data.actorSystem)
  const partnerSystem = physicalMac(data.partnerSystem)
  if (!actorSystem || !partnerSystem || actorSystem === partnerSystem ||
      !validPort(actorPort) || !validPort(partnerPort)) return
  return { bond, actorSystem, actorPort, partnerSystem, partnerPort }
}

// Linux if_bonding.h: both ends must be aggregatable and synchronized.
// Reject DEFAULTED and EXPIRED even if a previous partner ID remains visible.
function synchronized(state) {
  if (!/^(?:\d{1,3}|0x[\da-f]{1,2})$/i.test(state)) return false
  const bits = Number(state)
  return bits <= 255 && (bits & 0xcc) === 0x0c
}

function parseBond(bond, lines, result) {
  const header = {}, members = []
  let target = header, member
  for (const line of lines) {
    const field = /^\s*([^:]+):\s*(.*?)\s*$/.exec(line)
    if (!field) continue
    const [, key, value] = field
    if (key === 'Slave Interface') {
      member = { name: value }
      members.push(member)
      target = member
      continue
    }
    const pdu = /^details (actor|partner) lacp pdu$/.exec(key)
    if (pdu && member) {
      if (member[pdu[1]]) member.invalid = true
      target = member[pdu[1]] = {}
      continue
    }
    if (Object.hasOwn(target, key)) (member || header).invalid = true
    target[key] = value
  }
  if (header.invalid || !/^(?:IEEE )?802\.3ad\b/i.test(header['Bonding Mode']) ||
      (header['MII Status'] && header['MII Status'] !== 'up')) return
  for (const row of members) {
    const { name, actor, partner } = row
    if (!interfaceName.test(name) || name === bond) continue
    // A member moving between bonds while they are being read is ambiguous.
    const duplicate = result.has(name)
    result.set(name, null)
    if (duplicate || row.invalid || row['MII Status'] !== 'up' ||
        (header['Aggregator ID'] && header['Aggregator ID'] !== row['Aggregator ID']) ||
        !synchronized(actor?.['port state']) || !synchronized(partner?.['port state']) ||
        !/^\d+$/.test(actor['port number']) || !/^\d+$/.test(partner['port number'])) continue
    const record = normalizeLacp({
      bond, actorSystem: actor['system mac address'], actorPort: Number(actor['port number']),
      partnerSystem: partner['system mac address'], partnerPort: Number(partner['port number']),
    })
    if (record) result.set(name, record)
  }
}

export function parseLacp(stdout) {
  const groups = new Map(), result = new Map()
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const match = /^LACP\t([^\t]+)\t(.*)$/.exec(line)
    if (!match || !interfaceName.test(match[1])) continue
    const [, bond, row] = match
    if (!groups.has(bond)) groups.set(bond, [])
    groups.get(bond).push(row)
  }
  for (const [bond, lines] of groups) parseBond(bond, lines, result)
  return new Map([...result].filter(([, entry]) => entry))
}
