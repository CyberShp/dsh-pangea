export function physicalMac(value) {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^(?:[a-f\d]{12}|[a-f\d]{2}([:-])[a-f\d]{2}(?:\1[a-f\d]{2}){4}|[a-f\d]{4}([.-])[a-f\d]{4}\2[a-f\d]{4})$/.test(s)) return ''
  const digits = s.replace(/[.:-]/g, '')
  if (digits === '000000000000' || parseInt(digits.slice(0, 2), 16) % 2) return ''
  return digits.match(/../g).join(':')
}

// Huawei VRP can print different abbreviations in the interface and LLDP tables.
export function switchPortKey(name) {
  return name.trim().toUpperCase().replace(/GIGABITETHERNET(?=\d+\/)/, 'GE')
    .replace(/^ETHERNET(?=\d+\/)/, 'ETH').replace(/^XGE(?=\d+\/)/, '10GE')
}

export function switchPortText(device, port) {
  const row = port.switchObserved
  if (!row || device.switchDiscovery?.failedAt || row.collectedAt !== device.switchDiscovery?.collectedAt) return '本次未采到 · 已保留端口'
  const label = device.simulated ? '模拟' : '采集'
  const neighbors = row.neighbors.map(n => [n.systemName || n.chassisId, n.portId || n.portDescription].filter(Boolean).join(' / ')).filter(Boolean)
  return [label + ' ' + (row.link === 'unknown' ? '未知' : row.link.toUpperCase()),
    row.trunk, row.vlan && 'PVID ' + row.vlan.pvid,
    neighbors.length && 'LLDP ' + neighbors.join('、'), row.macs.length && row.macs.length + ' 个动态 MAC'].filter(Boolean).join(' · ')
}

export function manualSwitchPorts(ports) {
  return ports.map(({ switchObserved, ...p }) => switchObserved ? { ...p, link: 'unknown' } : p)
}

// Port names, including stack and breakout components, must agree in full.
// A manually named "01" is not evidence for slot 1/0/1.
export function mergeSwitch(device, result, profile, makeId = () => crypto.randomUUID()) {
  const { collectedAt, ports: rows, warnings = [] } = result || {}
  if (device.kind !== 'switch' || !collectedAt || !rows?.length) throw new Error('没有采集到交换机物理口，原端口已保留。')
  const old = new Map()
  for (const p of device.ports) {
    const key = switchPortKey(p.name)
    if (old.has(key)) throw new Error('已有端口 ' + old.get(key).name + ' 与 ' + p.name + ' 是同一个接口的不同写法，请先核对。')
    old.set(key, p)
  }
  const seen = new Set()
  const ports = rows.map(row => {
    const key = switchPortKey(row.name)
    if (seen.has(key)) throw new Error('交换机物理口名称重复，请检查端口回显。')
    seen.add(key)
    const previous = old.get(key)
    const details = {}
    for (const field of ['trunk', 'trunkState', 'trunkMacs', 'lacp', 'vlan', 'stats']) {
      if (row[field] != null) details[field] = row[field]
    }
    return { id: previous?.id || makeId(), name: previous?.name || row.name, link: row.link,
      switchObserved: { name: row.name, ...details, ...(row.localPortId && { localPortId: row.localPortId }), link: row.link, collectedAt, neighbors: row.neighbors || [], macs: row.macs || [] } }
  })
  const missing = device.ports.filter(p => !seen.has(switchPortKey(p.name)))
  const notices = [...warnings]
  if (missing.length) notices.push(missing.length + ' 个端口本次未采到，已保留原位置，状态为未知。')
  const switchDiscovery = { collectedAt, ...(result.local && { local: result.local }), profile: { id: profile.id, ip: profile.ip }, ...(notices.length && { warnings: notices }) }
  return { device: { ...device, address: profile.ip, switchDiscovery,
    ports: [...ports, ...missing.map(p => ({ ...p, link: 'unknown' }))] }, warnings: notices }
}

export async function scanSwitch(request, device, profile, signal) {
  const result = await request('/api/pangea-companion/environments', {
    method: 'POST', body: JSON.stringify({ action: 'collect_switch', profile: { id: profile.id, ip: profile.ip } }), signal,
  })
  return mergeSwitch(device, result, profile)
}
