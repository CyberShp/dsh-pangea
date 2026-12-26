const validName = nic => typeof nic === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/.test(nic)

// Keep exact keys. Queue, vport, multicast, error and byte counters can all
// change independently of the frames crossing a physical connector.
function fields(dir) {
  const rx = dir === 'rx'
  return [
    dir + '_broadcast_phy', 'mac_' + dir + '_broad_pkt_num', 'port.' + dir + '_broadcast',
    'eth-mac-BroadcastFrames' + (rx ? 'Received' : 'Xmitted') + 'OK',
    ...['_broadcast', '_broadcast_packets', '_broadcast_pkts', '_bcast', '_bcast_packets', '_bcast_pkts'].map(s => dir + s),
    dir + '_packets_phy', 'eth-mac-Frames' + (rx ? 'Received' : 'Transmitted') + 'OK',
    dir + '_packets', dir + '_pkts',
  ]
}
const rx = fields('rx'), tx = fields('tx')

export function counterCommand(nics) {
  if (!Array.isArray(nics) || !nics.length || !nics.every(validName)) {
    throw Object.assign(new Error('请选择有效的物理网口读取统计。'), { statusCode: 400 })
  }
  const names = [...new Set(nics)].map(nic => "'" + nic + "'").join(' ')
  // Filter on the device to avoid transferring thousands of queue counters.
  // Keep each decimal value as text, including when it exceeds 2^53.
  return `LC_ALL=C; export LC_ALL
command -v ethtool >/dev/null 2>&1 || exit 127
for nic in ${names}; do
  dev="/sys/class/net/$nic"
  [ -d "$dev/device" ] && [ ! -e "$dev/device/physfn" ] && [ ! -d "$dev/bonding" ] || continue
  printf 'PORT_COUNTERS\\t%s\\n' "$nic"
  stats=$(ethtool -S "$nic" 2>/dev/null) || stats=
  if ! printf '%s\\n' "$stats" | awk -F: '
    BEGIN { count = split("${[...rx, ...tx].join(' ')}", keys, " "); for (i=1; i<=count; i++) known[keys[i]]=1 }
    { key=$1; gsub(/[[:space:]]/, "", key); if (!(key in known)) next
      print $0
      if (key ~ /^rx_broad|^mac_rx_broad|^port[.]rx_broad|^rx_bcast/) r=1
      if (key ~ /^tx_broad|^mac_tx_broad|^port[.]tx_broad|^tx_bcast/) t=1 }
    END { exit !(r && t) }'; then
    if mac=$(ethtool -S "$nic" --groups eth-mac 2>/dev/null); then
      printf '%s\\n' "$mac"
    fi
  fi
  echo PORT_COUNTERS_END
done`
}

export function parseCounters(stdout) {
  const result = new Map()
  const seen = new Set()
  let nic, values
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('PORT_COUNTERS\t')) {
      nic = line.slice('PORT_COUNTERS\t'.length)
      values = new Map()
      if (!validName(nic) || seen.has(nic)) {
        result.delete(nic)
        nic = null
      } else seen.add(nic)
      continue
    }
    if (!nic) continue
    if (line === 'PORT_COUNTERS_END') {
      const counters = {}
      for (const [direction, order] of [['rx', rx], ['tx', tx]]) {
        const field = order.find(key => values.has(key))
        const value = values.get(field)
        if (value != null) counters[direction] = { field, value }
      }
      if (counters.rx || counters.tx) result.set(nic, counters)
      nic = null
      continue
    }
    const match = /^([\w.-]+)\s*:\s*(\d{1,20})$/.exec(line)
    if (!match) continue
    const [, field, digits] = match
    const value = BigInt(digits)
    if (value > 0xffffffffffffffffn) continue
    values.set(field, values.has(field) && values.get(field) !== value ? null : value)
  }
  return result
}

export function counterDelta(previous, current, direction) {
  if (direction !== 'rx' && direction !== 'tx') return null
  const a = previous?.[direction], b = current?.[direction]
  if (!a?.field || a.field !== b?.field || typeof a.value !== 'bigint' ||
      typeof b.value !== 'bigint' || a.value < 0n || b.value < a.value) return null
  return b.value - a.value
}
