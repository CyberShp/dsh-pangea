// Older inventories only stored port names. Project known slot-qualified
// names without renumbering endpoints or inferring any unreported empty bays.
export function deviceSlots(device) {
  if (Array.isArray(device.slots)) return device.slots
  const slots = new Map()
  for (const { id, name } of device.ports) {
    const match = /^((?:[\w-]+[./:])*(?:IOM|HBA|NIC|SLOT|CARD)\d+)[./:]P?\d+$/i.exec(name)
    if (!match || match[1].length > 48) continue
    const key = match[1].toLowerCase()
    if (!slots.has(key)) slots.set(key, { name: match[1], type: '', portIds: [] })
    slots.get(key).portIds.push(id)
  }
  return [...slots.values()]
}

export function slotNames(device) {
  const result = new Map()
  for (const slot of deviceSlots(device)) {
    for (const id of slot.portIds) result.set(id, slot.name)
  }
  return result
}

// A legacy fully qualified name can acquire its first slot on a live scan.
// Never allow this comparison to rename a jack, move it, or infer an H/L bay.
export function portIdentity(device, prior) {
  const names = slotNames(device)
  const scan = device.kind === 'array' && device.discovery
  return new Map(device.ports.map(p => {
    const slot = names.get(p.id)
    if (prior && slot && scan?.collectedAt && !scan.failedAt && p.observed?.collectedAt === scan.collectedAt) {
      const m = /^([A-D])(\d+)-(\d+)$/.exec(p.observed.slotPort)
      if (m && slot === m[1] + '.IOM' + m[2] && p.name.toLowerCase() === (slot + '.P' + m[3]).toLowerCase() &&
          prior.get(p.id) === JSON.stringify([null, p.name])) return [p.id, prior.get(p.id)]
    }
    return [p.id, JSON.stringify([slot, p.name])]
  }))
}

export function fullPortName(name, slot) {
  if (!slot) return name
  const prefix = name.slice(0, slot.length).toLowerCase()
  if (prefix === slot.toLowerCase() && /[./:]/.test(name.charAt(slot.length))) return name
  return slot + ' · ' + name
}

// Presentation only. A corrected slot must not change the stable identities
// used to save existing links. The Linux name stays last for path selection.
export function endpointLabel(port, slot) {
  const seen = port.hostObserved
  const bay = port.hostPlacement?.slot || seen?.slot || slot
  const name = seen?.name || port.name
  const label = port.hostPlacement?.portName || seen?.portName
  return label && label !== name ? [bay, label, name].filter(Boolean).join(' · ') : fullPortName(name, bay)
}

// Controller names are taken from the inventory, never from the enclosure
// model. Unqualified custom ports remain usable alongside assigned cards.
export function slotBanks(device) {
  const slots = deviceSlots(device)
  if (!slots.length) return []
  const ports = new Map(device.ports.map(p => [p.id, p]))
  const controllers = new Map()
  for (const slot of slots) {
    const parts = /^([A-Z])[./:](IOM\d+)$/i.exec(slot.name)
    const owner = parts ? parts[1].toUpperCase() : ''
    if (!controllers.has(owner)) controllers.set(owner, [])
    const group = slot.portIds.map(id => ports.get(id)).filter(Boolean)
    for (const p of group) ports.delete(p.id)
    controllers.get(owner).push({ ...slot, label: parts?.[2] || slot.name, ports: group })
  }
  const banks = [...controllers].sort(([a], [b]) => a.localeCompare(b)).map(([name, cards]) => ({
    name, cards: cards.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true })),
  }))
  if (ports.size) banks.push({ name: '', cards: [{ name: '', type: '', label: '未分槽', ports: [...ports.values()] }] })
  return banks
}
