import { observedLink } from './dorado-discovery.js'

// The saved diagram identifies the ports to compare. Its lights and addresses
// are never used as evidence for the start or end of a verification.
export function networkScope(network, hints = {}) {
  if (!network) return {}
  const paths = network.paths
  const fields = { host: 'host_nic', array: 'array_port' }
  const scope = {}
  for (const [target, key] of Object.entries(fields)) {
    if (!network[target]) continue
    const ends = network.links.flatMap(({ a, b }, index) => [a, b]
      .filter(end => end.role === target && end.device === network[target].name)
      .map(end => ({ index, ...end })))
    const display = end => end?.wwpn || end?.host_missing ? null : target === 'host'
      ? end?.nic || end?.port?.split(' · ').at(-1)
      : end?.slot_port || end?.port
    const members = new Map()
    function add(name, role) {
      if (!name) return
      const port = target === 'host' ? name.split('@')[0] : name
      if (!members.has(port)) members.set(port, new Set())
      if (role) members.get(port).add(role)
    }
    if (paths) {
      for (const role of ['target', 'control']) {
        const path = paths[role]
        if (!path) continue
        const end = ends.find(end => path.link_indices?.includes(end.index))
        const business = (role === 'target' && hints[key]) || path[key]
        if (target === 'host') {
          // A VLAN can remain UP when one bond member is down. Observe the
          // selected physical jack even if a different business NIC was typed.
          add(path.host_physical_nic || display(end), role)
          const route = path.host_candidates?.find(row => row.nic === business?.split('@')[0])
          for (const nic of route?.via || []) add(nic, role)
        }
        add(business || display(end), role)
      }
    } else if (hints[key]) add(hints[key])
    else for (const end of ends) add(display(end))
    if (members.size) {
      scope[target] = {
        ports: [...members.keys()],
        roles: Object.fromEntries([...members].map(([port, roles]) => [port, [...roles]])),
        dorado: target === 'array' && ends.some(end => end.slot_port || /\bDorado\b/i.test(end.device_model)),
      }
    }
  }
  return scope
}

function observe(target, port, snapshot, dorado, resolve) {
  if (!snapshot || snapshot.partial_read) return {}
  const entries = snapshot.port_map || []
  const match = resolve([port], entries)
  // A Linux NIC and array logical port may share a NIC name. Prefer
  // the array observation for a slot, never guess across controllers.
  const array = match.matched_ports.filter(row => row.kind === 'array_port')
  const candidates = target === 'array' && array.length ? array : match.matched_ports
  const row = candidates.length === 1 ? candidates[0] : null
  const address = match.specs.find(s => s.controller && s.slot && s.port)
  const letter = address && 'ABCD'[address.controller]
  let link
  if (dorado && letter) {
    // Array running state is not a substitute for a measured Link.
    const state = observedLink(snapshot.dorado_links?.[letter + address.slot + '-' + address.port])
    if (state !== 'unknown') link = state.toUpperCase()
  } else {
    const state = row?.state?.toUpperCase().replace(/^LINK_/, '')
    if (state === 'UP' || state === 'DOWN') link = state
  }
  // An incomplete ip addr run can still emit some addresses. Never treat
  // its partial list as evidence that the other addresses were removed.
  let ips
  if (row?.kind === 'host_nic' && snapshot.addresses_read) ips = '无'
  if (row?.ips?.length && (row.kind === 'array_port' || snapshot.addresses_read)) {
    ips = [...new Set(row.ips)].sort().join(', ')
  }
  return { link, ips }
}

export function compareNetwork(scope, before, after, resolve) {
  const rows = []
  const changes = []
  let checked = 0
  let unknown = 0
  for (const [target, { ports, roles, dorado }] of Object.entries(scope)) {
    // A handwritten B0-0 and the saved B.IOM0.P0 refer to the same jack.
    // Keep the controller in the key so A.IOM0.P0 remains a separate check.
    const unique = new Map()
    for (const port of ports) {
      const slot = target === 'array' && resolve([port]).specs.find(s => s.controller && s.slot && s.port)
      const key = slot?.canonical || port
      if (!unique.has(key)) unique.set(key, { port, owners: new Set() })
      for (const role of roles?.[port] || []) unique.get(key).owners.add(role)
    }
    for (const { port, owners } of unique.values()) {
      const start = observe(target, port, before?.[target], dorado, resolve)
      const end = observe(target, port, after?.[target], dorado, resolve)
      for (const field of ['link', 'ips']) {
        const previous = start[field]
        const current = end[field]
        if (field === 'ips' && target === 'array' && !previous && !current) continue
        const missing = !previous || !current
        if (missing) unknown++
        else checked++
        const status = missing ? 'unknown' : previous !== current ? 'changed' : 'unchanged'
        const item = { target, port, field, before: previous || '未采到', after: current || '未采到', unknown: missing }
        rows.push({ ...item, roles: [...owners], status })
        if (status !== 'unchanged') changes.push(item)
      }
    }
  }
  const status = changes.some(change => !change.unknown) ? 'changed'
    : unknown || !checked ? 'unknown' : 'unchanged'
  return { status, checked, unknown, changes, rows }
}
