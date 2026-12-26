function uniqueIndex(rows, key) {
  const index = new Map()
  for (const row of rows) {
    const value = key(row)
    if (value) index.set(value, index.has(value) ? null : row)
  }
  return index
}

const identity = row => (row.wwpn || row.permanentMac)?.toLowerCase()
const location = row => row.bdf && (row.portName || row.devPort != null) &&
  [row.bdf, row.portName || '#' + row.devPort].join('/')
const name = row => row.name.toLowerCase()

// Match the whole scan in priority order, so a renamed interface cannot be
// stolen by another interface that has just acquired its former name.
function correlate(ports, physical) {
  const matches = new Map(), used = new Set()
  for (const key of [identity, location, name]) {
    const old = uniqueIndex(ports, p => key(p.hostObserved || p))
    for (const [value, row] of uniqueIndex(physical, key)) {
      const port = old.get(value)
      if (!row || !port || matches.has(row) || used.has(port)) continue
      const prev = port.hostObserved
      if (prev && key !== identity) {
        if (identity(prev) && identity(row) && identity(prev) !== identity(row)) continue
        if (!!prev.wwpn !== !!row.wwpn) continue
        if (key === name && ((prev.bdf && row.bdf && prev.bdf !== row.bdf) ||
          (prev.portName && row.portName && prev.portName !== row.portName) ||
          (prev.devPort != null && row.devPort != null && prev.devPort !== row.devPort))) continue
      }
      matches.set(row, port)
      used.add(port)
    }
  }
  return matches
}

export function mergeHost(device, result, profile, makeId = () => globalThis.crypto.randomUUID()) {
  const { interfaces, collectedAt, system, cards } = result
  const physical = interfaces?.filter(row => row.kind === 'physical')
  if (!physical || (!physical.length && !cards?.length) || !collectedAt) throw new Error('本次未发现物理网口，原有端口保持不变。')
  const matches = correlate(device.ports, physical)
  const warnings = [...(result.warnings || [])]
  const names = new Set(device.ports.map(name))
  const refreshed = new Map(), added = []
  for (const row of physical) {
    const old = matches.get(row)
    const observation = { link: row.link, hostObserved: { ...row, collectedAt } }
    if (old) {
      refreshed.set(old, { ...old, ...observation })
      if (old.hostObserved && old.hostObserved.name !== row.name) {
        warnings.push(old.hostObserved.name + ' 已更名为 ' + row.name + '，沿用端口 ' + old.name + ' 和原接线。')
      }
      continue
    }
    let label = row.name
    for (let n = 2; names.has(label.toLowerCase()); n++) label = row.name + ' (' + n + ')'
    names.add(label.toLowerCase())
    if (label !== row.name) warnings.push(row.name + ' 与原端口身份不符，新增 ' + label + '，请核对接线。')
    added.push({ id: makeId(), name: label, ...observation })
  }
  const ports = device.ports.map(p => refreshed.get(p) || (p.hostObserved ? { ...p, link: 'unknown' } : p)).concat(added)
  const stale = ports.filter(p => p.hostObserved && p.hostObserved.collectedAt !== collectedAt)
  if (stale.length) warnings.push('本次未采到 ' + stale.map(p => p.name).join('、') + '，已保留端口和接线。')
  const logical = interfaces.filter(row => row.kind !== 'physical').map(row => ({ ...row, collectedAt }))
  const hostDiscovery = { collectedAt, profile: { id: profile.id, ip: profile.ip }, logical,
    ...(system && { system }), ...(cards && { cards }) }
  return { device: { ...device, address: profile.ip, ports, hostDiscovery }, warnings }
}

export async function scanHost(request, device, profile, signal) {
  if (!profile?.id || !profile.ip) throw new Error('请选择主机直连配置。')
  if (device.address?.trim() && device.address.trim() !== profile.ip) throw new Error('所选主机直连配置与管理地址不一致。')
  const result = await request('/api/pangea-companion/environments', {
    method: 'POST', body: JSON.stringify({ action: 'collect_host', profile: { id: profile.id, ip: profile.ip } }), signal,
  })
  return mergeHost(device, result, profile)
}

export function manualHostPorts(ports) {
  return ports.map(({ hostObserved, ...port }) => hostObserved ? { ...port, link: 'unknown' } : port)
}

export function hostScanSummary(device) {
  const current = device.ports.filter(p => p.hostObserved?.collectedAt === device.hostDiscovery.collectedAt)
  const up = current.filter(p => p.link === 'up').length
  const down = current.filter(p => p.link === 'down').length
  const label = device.hostDiscovery.system?.virtual ? ' 个虚拟机接口' : ' 个物理口'
  const cards = device.hostDiscovery.cards?.length || 0
  return '已采集 ' + current.length + label + ' · ' + up + ' 亮 / ' + down + ' 灭 / ' + (current.length - up - down) + ' 未知' +
    (cards ? ' · ' + cards + ' 个 PCI 功能未关联端口' : '')
}

export function hostInterfaceText(row) {
  const rate = row.speedMbps
  const speed = rate ? (rate >= 1000 ? rate / 1000 + ' Gbps' : rate + ' Mbps') : ''
  return [speed, row.bond && '成员 → ' + row.bond, row.vlan && 'VLAN ' + row.vlan,
    row.parent && '下层接口 ' + row.parent, ...row.ips].filter(Boolean).join(' · ')
}
