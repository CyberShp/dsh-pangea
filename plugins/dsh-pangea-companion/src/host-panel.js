// Rear elevation, looking directly at the connectors. Each label is a *possible*
// location, not evidence of a fitted riser, NIC or free slot. Reference figures:
// - Huawei FusionServer 2288H V5 White Paper 08, 4-7, 4-13/14 and 4-35 (LOM + flexible NIC).
// - FusionServer 2288H V6 Technical White Paper 17, 5-28 and 5-102 (standard 8-slot chassis).
//   Figures 5-103/104 are different GPU and 11-slot versions, not the base layout.
// - FusionServer 1288H V6 Technical White Paper 14, 5-10, 5-36 (two risers, 2+1).
// - Huawei TaiShan 200 Server (Model 2280) User Guide 17, 2-11 and 2-34,
//   TaiShan 2280 V2 Server User Guide 01, 2-33. Never infer slots from default BDFs.
export const hostModelOptions = {
  auto: '自动识别机型',
  '2288H-V6': '华为 FusionServer 2288H V6 · 标准 8 槽',
  '2288H-V5': '华为 FusionServer 2288H V5',
  '1288H-V6': '华为 FusionServer 1288H V6',
  'TS200-2280': '华为 TaiShan 200 · 2280 / 2280 V2',
  generic: '通用 Linux 主机',
  virtual: '虚拟机',
}

const layouts = {
  '2288H-V6': ['OCP 1', 'OCP 2'],
  '2288H-V5': ['LOM', 'FlexIO 1'],
  '1288H-V6': ['OCP 1', 'OCP 2'],
  'TS200-2280': ['FlexIO 1', 'FlexIO 2'],
}

function identify({ vendor = '', product = '', version = '', virtual } = {}) {
  if (virtual || /\b(?:VMware|VirtualBox|KVM|QEMU|Virtual Machine|Xen|OpenStack|HVM domU)\b/i.test(vendor + ' ' + product)) return 'virtual'
  const dmi = (product + ' ' + version).toUpperCase().replace(/[-_()]+/g, ' ').trim()
  const fusion = /\b(2288H|1288H)\s*V([56])\b/.exec(dmi)
  if (fusion && !(fusion[1] === '1288H' && fusion[2] === '5')) return fusion[1] + '-V' + fusion[2]
  if (/\bTAISHAN\s*200\s*(?:SERVER\s*)?(?:MODEL\s*)?2280\b(?!\s*V(?!2\b)\d)/.test(dmi) ||
      /\b(?:TAISHAN\s*2280\s*V2|TS200\s*2280)\b/.test(dmi)) return 'TS200-2280'
  return 'generic'
}

export function hostProfile(device) {
  const requested = device.model
  const id = requested !== 'auto' && Object.hasOwn(hostModelOptions, requested)
    ? requested : identify(device.hostDiscovery?.system)
  const nic = layouts[id] || []
  const count = id === '1288H-V6' ? 3 : nic.length ? 8 : 0
  const slots = Array.from({ length: count }, (_, i) => 'SLOT ' + (i + 1)).concat(nic)
  return { id, label: hostModelOptions[id], slots }
}

export function hasHostPanel(device) {
  return device.kind === 'host' && !!(device.hostDiscovery ||
    device.model !== 'auto' && Object.hasOwn(hostModelOptions, device.model) ||
    device.ports?.some(p => p.hostPlacement || p.hostObserved))
}

function slotName(value, id) {
  const raw = String(value || '').trim()
  const pci = /^(?:PCIe?[\s_-]*)?(?:slot[\s_:-]*)?(\d+)$/i.exec(raw)
  if (pci) return 'SLOT ' + Number(pci[1])
  const flex = /^(Flex\s*IO|OCP)[\s_-]*(?:slot[\s_:-]*)?(\d+)$/i.exec(raw)
  if (flex) {
    // On these two V6 machines the physical FlexIO positions take OCP 3.0 NICs.
    return (/^ocp$/i.test(flex[1]) || id.endsWith('-V6') ? 'OCP ' : 'FlexIO ') + Number(flex[2])
  }
  if (id === '2288H-V5' && /^(?:LOM|onboard|板载)$/i.test(raw)) return 'LOM'
  if (id === '2288H-V5' && /^Flex\s*IO$/i.test(raw)) return 'FlexIO 1'
  return raw
}

// Keep the original port objects (including persistent IDs) for the wiring
// editor. A PCI device groups its functions but never determines a physical bay.
export function hostPortGroups(device) {
  const { id, slots } = hostProfile(device)
  const groups = new Map()
  const vm = id === 'virtual'
  const manual = new Map()
  function groupFor(row, port, saved) {
    const slot = slotName(port?.hostPlacement?.slot?.trim() || row?.slot?.trim() || saved?.name, id)
    const pci = row?.bdf?.toLowerCase().replace(/\.[0-7]$/, '')
    const bay = vm ? '虚拟网口' : slot || (pci ? 'PCI ' + pci : '待定位')
    if (!groups.has(bay)) groups.set(bay, {
      bay, located: !vm && !!slot && (!slots.length || slots.includes(slot)),
      ports: [], cards: [], manualType: '', empty: false,
    })
    const group = groups.get(bay)
    if (saved?.type) group.manualType ||= saved.type
    return group
  }
  // Existing inventories store card membership by port ID. A correction or
  // discovery can override its location without changing the saved endpoints.
  for (const saved of vm ? [] : device.slots || []) {
    if (!saved.portIds.length) groupFor(null, null, saved)
    for (const portId of saved.portIds) manual.set(portId, saved)
  }
  for (const port of device.ports || []) {
    groupFor(port.hostObserved, port, manual.get(port.id)).ports.push(port)
  }
  if (!vm) for (const card of device.hostDiscovery?.cards || []) groupFor(card).cards.push(card)
  for (const group of groups.values()) {
    group.empty = !group.ports.length && !group.cards.length
  }
  return [...groups.values()]
}

const natural = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function contacts(ports, virtual) {
  const labels = new Map()
  const mapped = ports.map(port => {
    const obs = port.hostObserved
    const manual = port.hostPlacement?.portName?.trim()
    const label = virtual ? '' : manual || obs?.portName || (Number.isInteger(obs?.devPort) ? 'P' + obs.devPort : '')
    const key = label.toLowerCase()
    labels.set(key, (labels.get(key) || 0) + 1)
    return { port, label, manual, key }
  })
  // Several drivers report dev_port=0 on every PCI function. Repeated
  // numbers do not identify a socket. Retain the actual interface names.
  for (const entry of mapped) {
    if (!entry.label || !entry.manual && labels.get(entry.key) > 1) {
      entry.label = entry.port.hostObserved?.name || entry.port.name
    }
  }
  return mapped.sort((a, b) => natural.compare(a.label, b.label))
}

export function hostPanel(h, device, renderPort) {
  const { id, slots, label } = hostProfile(device)
  const groups = hostPortGroups(device)
  const fixed = new Map(groups.map(g => [g.bay, g]))
  const extra = groups.filter(g => !slots.includes(g.bay))
  const vm = id === 'virtual'

  function bay(name, area) {
    const group = fixed.get(name)
    const { ports = [], cards = [] } = group || {}
    const rows = [...ports.map(p => p.hostObserved), ...cards]
    const sockets = contacts(ports, vm)
    const longest = sockets.reduce((n, s) => Math.max(n, s.label.length), 0)
    const models = [...new Set(rows.map(r => r?.model).filter(Boolean))]
    const detail = group?.empty ? '手工空槽' : models.join(' / ') || group?.manualType || rows.find(r => r?.driver)?.driver
    const caption = name === 'LOM' ? '板载 LOM' : name
    const title = [caption, group ? detail : '可选位置，未确认在位', ...cards.map(c => c.bdf)].filter(Boolean).join(' · ')
    return h('section', {
      key: name, className: 'hp-bay', 'data-bay': name, 'data-known': !!group, 'data-empty': group?.empty, 'aria-label': title, title,
      style: area ? { gridArea: area } : undefined,
    },
    h('div', { className: 'hp-label' }, h('b', null, caption),
      group ? h('span', null, detail) : h('i', { 'aria-hidden': true })),
    group && !group.empty && (ports.length
      ? h('div', {
        className: 'mt-face hp-face',
        style: longest > 3 ? { '--hp-port-width': Math.min(142, longest * 7 + 20) + 'px' } : undefined,
      }, sockets.map(({ port, label }) => renderPort(port, label, name)))
      : h('span', { className: 'hp-missing' }, '已识别卡件 · 未采到端口')))
  }

  const slim = id === '1288H-V6'
  const count = slots.length - 2
  return h('div', { className: 'hp-panel', role: 'group', 'aria-label': label + (slots.length ? ' 接线面' : ' 网口'), 'data-profile': id },
    slots.length > 0 && h('div', { className: 'hp-frame', 'data-height': slim ? '1U' : '2U' },
      slots.map((name, i) => bay(name, i < count ? 's' + (i + 1) : 'nic' + (i - count + 1))),
      !slim && h('div', { className: 'hp-vent', 'aria-hidden': true }),
      h('div', { className: 'hp-admin', title: '管理口、串口、VGA 与 USB' },
        h('span', null, '管理'), h('div', { 'aria-hidden': true }, h('i'), h('i'), h('i'))),
      h('div', { className: 'hp-power' }, [1, 2].map(n => h('div', { key: n },
        h('i', { 'aria-hidden': true }), h('span', null, 'PSU ' + n))))),
    slots.some(name => !fixed.has(name)) && h('div', { className: 'hp-guide' }, '网纹表示可选位置，在位情况待确认'),
    extra.length > 0 && h('div', { className: 'hp-more' },
      !vm && h('div', { className: 'hp-guide' }, slots.length ? '槽位待核对' : '按槽位或 PCI 地址分组'),
      h('div', { className: 'hp-groups' }, extra.map(g => bay(g.bay)))),
    !slots.length && !extra.length && h('div', { className: 'hp-guide' }, '暂无网口记录'))
}
