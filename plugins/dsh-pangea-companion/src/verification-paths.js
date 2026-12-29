// A path is an explicit set of cables, not a route inferred from switch
// membership. Both the browser and the service resolve it against the same
// inventory revision. Only endpoint references travel back to the server.
const pathNames = { target: '目标路径', control: '对照路径' }

function ipKey(value) {
  const ip = String(value || '').split('/')[0].toLowerCase()
  if (!ip.includes(':')) return ip
  // Compare compressed Linux addresses with expanded management addresses.
  try { return new URL('http://[' + ip.split('%')[0] + ']/').hostname.slice(1, -1) }
  catch { return ip }
}

function hostDefaults(host, selected) {
  // A free-form jack label (e.g. P0) is not necessarily a Linux NIC.
  if (host.wwpn || host.host_missing) return {}
  const name = host.port.split(' · ').at(-1)
  const nic = host.nic || (/^(?:eth|en|ib|bond|vlan|team)[\w.:-]+$/i.test(name) ? name : '')
  if (!nic) return {}
  const management = new Set([selected.host, selected.array].flatMap(item =>
    item ? [item.address, ...(item.mgmt_ips || [])].map(ipKey) : []))
  const excluded = new Set(selected.host.mgmt_nics || [])
  const business = ip => !management.has(ip) &&
    !/^(?:127\.|169\.254\.|0\.0\.0\.0$|::1?$|fe[89ab][0-9a-f]:)/i.test(ip)
  const logical = host.logical || []
  const candidates = [{ nic, ips: host.ips, via: [nic] }, ...logical]
    .filter(row => !excluded.has(row.nic))
    .map(row => ({ ...row, ips: [...new Set((row.ips || []).map(ipKey).filter(business))] }))
  const addressed = candidates.filter(row => row.ips.length)
  // Several VLANs can share one wire. In that case the member NIC is
  // still the physical endpoint, but is not a business-interface default.
  const layered = Boolean(logical.length || host.bond)
  const chosen = addressed.length === 1 ? addressed[0] : !layered ? candidates[0] : undefined
  return {
    ...(layered && { host_physical_nic: nic }),
    ...(chosen && { host_nic: chosen.nic }),
    ...(chosen?.ips.length === 1 && addressed.length === 1 && { host_ip: chosen.ips[0] }),
    ...(logical.length || chosen?.ips.length > 1 ? { host_candidates: candidates } : {}),
  }
}

function resolvePath(links, indices, selected, label) {
  const graph = new Map()
  const terminals = {}
  for (const i of indices) {
    const { a, b } = links[i]
    for (const end of [a, b]) {
      if (end.role !== 'switch') {
        if (selected[end.role]?.name !== end.device) return { issue: label + '中包含其他设备，请按本次核验对象选线。' }
        if (terminals[end.role]) return { issue: label + '只能选择一个' + (end.role === 'host' ? '主机' : '阵列') + '端口。' }
        terminals[end.role] = end
      }
      const edges = graph.get(end.device) || []
      edges.push({ i, next: end === a ? b.device : a.device })
      if (edges.length > 2) return { issue: label + '包含分支，请只保留同一路径上的接线。' }
      graph.set(end.device, edges)
    }
  }
  const missing = ['host', 'array'].filter(role => selected[role] && !terminals[role])
  if (missing.length) return { issue: label + '还需选择' + missing.map(role => selected[role].name).join('、') + '的接线。' }
  const { host, array } = terminals
  let at = (host || array)?.device
  const ordered = []
  const visited = new Set()
  while (at && !visited.has(at)) {
    visited.add(at)
    const edge = graph.get(at).find(e => e.i !== ordered.at(-1))
    if (!edge) break
    ordered.push(edge.i)
    at = edge.next
  }
  if (!ordered.length || ordered.length !== indices.length || visited.size !== ordered.length + 1) {
    return { issue: label + '的接线没有连成一条路径，请核对交换机和两端端口。' }
  }
  const path = { link_indices: ordered, ...(host && hostDefaults(host, selected)) }
  if (array) {
    const slot = /^([A-D])(\d+)-(\d+)$/.exec(array.slot_port || '')
    const controller = slot?.[1] || /^([A-D])\.IOM\d+\./i.exec(array.port)?.[1]?.toUpperCase()
    if (controller) path.controller = controller
    const port = slot ? controller + '.IOM' + slot[2] + '.P' + slot[3] : array.port
    if (port.length <= 128) path.array_port = port
    if (array.port_id) path.port_id = array.port_id
  }
  return { path }
}

export function resolveWiringPaths(links, request, selected, hostInterfaces) {
  if (request == null) return hostInterfaces?.target || hostInterfaces?.control ? { issue: '请先选择目标路径。' } : {}
  const used = new Set()
  const paths = {}
  for (const [key, label] of Object.entries(pathNames)) {
    const indices = request[key]
    const choice = hostInterfaces?.[key]
    if (indices == null && key === 'control' && !choice) continue
    if (!Array.isArray(indices) || !indices.length) return { issue: '请先选择' + label + '。' }
    for (const i of indices) {
      if (!Number.isSafeInteger(i) || !links[i]) return { issue: '所选接线已变化，请重新选择路径。' }
      if (links[i].peer_conflict) return {
        issue: label + ' #' + String(i + 1).padStart(2, '0') + ' 接线不符。' + links[i].peer_conflict + '。请先到环境组网核对接线。',
      }
      if (used.has(i)) return { issue: '同一条接线不能重复选用。' }
      used.add(i)
    }
    const { path, issue } = resolvePath(links, indices, selected, label)
    if (issue) return { issue }
    if (choice) {
      const current = path.host_candidates?.find(row => row.nic === choice.nic)
      if (!current || (choice.ip != null && !current.ips.includes(choice.ip))) {
        return { issue: label + '的业务接口或 IP 已变化，请重新选择业务接口。' }
      }
      path.host_nic = current.nic
      delete path.host_ip
      if (choice.ip != null || current.ips.length === 1) path.host_ip = choice.ip ?? current.ips[0]
    }
    paths[key] = path
  }
  return { paths }
}
