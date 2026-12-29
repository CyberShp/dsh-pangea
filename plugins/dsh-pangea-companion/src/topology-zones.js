// Split the overview by whole bundles, never by wire count. A shared device
// can appear in several zones, but only one zone owns each physical bundle.
const zoneSize = 8
const priority = { switch: 0, array: 1, host: 2 }
const order = new Intl.Collator('en', { numeric: true })
const byId = (a, b) => order.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)
const byOwner = (a, b) => priority[a.kind] - priority[b.kind] || byId(a.id, b.id)

export function bundleZones(devices, groups) {
  const idle = new Map(devices.map(d => [d.id, d]))
  const owners = new Map()
  for (const group of groups) {
    const { from, to } = group
    idle.delete(from.id)
    idle.delete(to.id)
    // An inter-switch trunk belongs to the lower ID, regardless of the
    // registration direction or user-assigned display names.
    const [owner, peer] = byOwner(from, to) <= 0 ? [from, to] : [to, from]
    if (!owners.has(owner.id)) owners.set(owner.id, { owner, entries: [] })
    owners.get(owner.id).entries.push({ group, peer })
  }

  const zones = []
  function split(id, name, items, owner) {
    const count = Math.ceil(items.length / zoneSize)
    for (let i = 0; i < count; i++) {
      const part = items.slice(Math.floor(i * items.length / count), Math.floor((i + 1) * items.length / count))
      const members = owner ? new Map([[owner.id, owner]]) : null
      if (members) for (const { peer } of part) members.set(peer.id, peer)
      zones.push({
        id: id + ':' + (i + 1), name: name + (count > 1 ? ' · ' + (i + 1) + '/' + count : ''),
        groups: owner ? part.map(e => e.group) : [],
        devices: members ? [...members.values()] : part,
      })
    }
  }

  for (const { owner, entries } of [...owners.values()].sort((a, b) => byOwner(a.owner, b.owner))) {
    entries.sort((a, b) => byOwner(a.peer, b.peer) || byId(a.group.key, b.group.key))
    const label = owner.kind === 'switch' ? '交换机 · ' : '直连 · '
    split(owner.kind + ':' + encodeURIComponent(owner.id), label + owner.name, entries, owner)
  }
  split('idle', '无完整接线的设备', [...idle.values()].sort(byOwner))
  return zones
}
