// Rear elevations, from the cable side. The labels are physical locations in one
// chassis. Do not infer a controller, a CardNo, a BoardId or live connectivity.
// V6 hardware runs both 6.x and V700R001. A software version alone does
// not identify the chassis. See 2U figures 3-9, 3-25, 3-41/42, 3-59 and §3.7:
// https://www.scribd.com/document/1020724149/OceanStor-Dorado-3000-V6-Dorado-5000-V6-And-Dorado-6000-V6-6-x-V700R001-Product-Description
// https://carrier.huawei.com/~/media/cnbgv2/download/products/it-new/oceanstor-dorado-5000.pdf#page=15
// https://www.scribd.com/document/1094385904/OceanStor-Dorado-2000-Series-6-1-x-V700R001-Quick-Installation-Guide-pdf
// 4U H/L bank order and matching rear panels:
// https://www.scribd.com/document/510206329/OceanStor-Dorado-8000-V6-and-Dorado-18000-V6-6-0-1-Product-Description
// https://carrier.huawei.com/~/media/cnbgv2/download/products/it-new/oceanstor-dorado-180006800.pdf#page=14
// https://info.support.huawei.com/storage/docs/zh-cn/dorado-6.0.0/parts-replacement-18800k/partsrep_5600k18800k_056.html
// https://info.support.huawei.com/storage/docs/zh-cn/dorado-6.0.0/parts-replacement-18800k/partsrep_5600k18800k_055.html
const controllers = ['A', 'B']
const numbered = (count, prefix, start = 0) => Array.from({ length: count }, (_, i) => prefix + (i + start))

// Empty positions in the grid contain fixed connectors. Only the onboard
// business ports are selectable. Their labels are for wiring, not CLI arguments.
function dual(model, media, slots, generation = 'V6') {
  const id = [model, generation, media].filter(Boolean).join('-').toLowerCase()
  const label = ['OceanStor Dorado', model, generation, '(' + media + ')'].filter(Boolean).join(' ')
  const nvme = media === 'NVMe'
  const rows = [], onboardRows = [], onboardSidePorts = []
  for (const c of controllers) {
    const iom = numbered(slots, c + '.IOM')
    if (slots === 6) {
      rows.push(iom.slice(0, 3), iom.slice(3))
      onboardRows.push([], [])
      continue
    }
    const optical = numbered(slots === 2 ? 2 : 4, c + '.10GE.P', 4)
    onboardSidePorts.push(...numbered(4, c + '.GE.P'))
    if (!nvme) onboardSidePorts.push(...optical)
    if (slots === 2) {
      rows.push(iom)
      onboardRows.push([])
    } else {
      rows.push(iom.slice(0, 2), ['', iom[2]])
      onboardRows.push([], nvme ? optical : [])
    }
  }
  const onboard = slots === 6 ? (nvme ? '100G RDMA 扩展口' : 'Mini SAS HD 或 100G RDMA 扩展口')
    : slots === 2 ? '每控 4 个 GE 电口、2 个 10GE 光口' : '每控 4 个 GE 电口、4 个 10GE 光口'
  return {
    id, label, layout: 'dual', rows, frontSlots: nvme && slots === 6 ? 36 : 25,
    onboard, onboardRows, onboardSidePorts, onboardPorts: [...onboardSidePorts, ...onboardRows.flat()],
  }
}

function matrix(model) {
  const suffix = model.endsWith('K') ? '' : ' V6'
  return {
    id: model.toLowerCase() + (suffix ? '-v6' : ''), label: 'OceanStor Dorado ' + model + suffix,
    layout: 'matrix', rows: [numbered(14, 'IOM.H'), numbered(14, 'IOM.L')], frontSlots: 0,
    onboard: 'SMM 0 / SMM 1 管理模块', onboardRows: [[], []], onboardSidePorts: [], onboardPorts: [],
  }
}

export const doradoModels = [
  ...['2000', '2100'].map(model => dual(model, 'SAS', 2, '')),
  ...['3000', '5300', '5000', '5500', '5600', '6000'].flatMap(model =>
    ['NVMe', 'SAS'].map(media => dual(model, media, ['3000', '5300'].includes(model) ? 3 : 6))),
  dual('5600K', 'NVMe', 6, ''),
  ...['6800', '8000', '18000', '18500', '18800', '18800K'].map(matrix),
]

// Port-count presets for offline wiring. Users may choose any preset or
// supply their own label and count, independent of product support matrices.
// SIO64GbFE (03050RME): https://eabr.org/procurement/03072026/
export const doradoCards = [
  ['25g-toe', '25G TOE', 4], ['25g-roce', '25G RoCE', 4], ['25g-eth', '25G ETH', 4],
  ['100g-toe', '100G TOE', 2], ['100g-roce', '100G RoCE', 2], ['100g-eth', '100G ETH', 2],
  ['10g-toe', '10G TOE', 4], ['10g-eth', '10G ETH', 4], ['10g-base-t', '10G ETH 电口', 4],
  ['ge', 'GE 电口', 4], ['40g-eth', '40G ETH', 2],
  ['8g-fc', '8G FC', 4], ['16g-fc', '16G FC', 4], ['32g-fc', '32G FC', 4], ['64g-fc', '64G FC', 4],
  ['smartio', 'SmartIO', 4], ['12g-sas', '12G SAS', 4],
  ['100g-rdma', '100G RDMA 后端', 2], ['25g-scale-out', '25G RDMA 扩控', 4],
  ['100g-scale-out', '100G RDMA 扩控', 2],
].map(([id, label, count]) => ({ id, label, count }))

export function doradoModel(idOrLabel) {
  return doradoModels.find(item => item.id === idOrLabel || item.label === idOrLabel) ?? null
}

// Legacy free-form devices can have the same display name. Preserve their
// original slot layout unless every slot matches the physical template.
export function doradoProfile(device) {
  const model = device?.kind === 'array' && doradoModel(device.model)
  if (!model || !Array.isArray(device.slots)) return null
  const expected = model.rows.flat().filter(Boolean)
  const names = new Set(device.slots.map(slot => slot?.name))
  return expected.length === device.slots.length && expected.every(name => names.has(name)) ? model : null
}

const newId = () => globalThis.crypto.randomUUID()

export function doradoDevice(modelId, makeId = newId) {
  const profile = doradoModel(modelId)
  if (!profile) throw new Error('请选择 Dorado 机型')
  return {
    model: profile.label,
    slots: profile.rows.flat().filter(Boolean).map(name => ({ name, type: '', portIds: [] })),
    ports: profile.onboardPorts.map(name => ({ id: makeId(), name, link: 'unknown' })),
  }
}

export function doradoSetCard(device, slotName, card, makeId = newId) {
  const slot = device.slots.find(item => item.name === slotName)
  if (!slot) throw new Error('请选择接口模块槽位')
  const definition = typeof card === 'string' ? doradoCards.find(item => item.id === card) : card
  const type = typeof definition?.label === 'string' ? definition.label.trim() : ''
  const count = card === null ? 0 : definition?.count
  if (card !== null) {
    if (!type || type.length > 64) throw new Error('请填写不超过 64 个字符的卡件型号')
    if (!Number.isInteger(count) || count < 1 || count > 256) throw new Error('卡件端口数应为 1 到 256 之间的整数')
  }

  // A re-selection must leave migrated port labels, order and IDs intact.
  if (slot.type === type && slot.portIds.length === count && !(slot.observed && !card)) return device
  const previous = new Set(slot.portIds)
  const existing = new Map(device.ports.filter(port => previous.has(port.id)).map(port => [port.name, port]))
  const ports = device.ports.filter(port => !previous.has(port.id))
  const attached = numbered(count, slot.name + '.P').map(name => {
    const old = existing.get(name)
    if (old && type === slot.type && !old.observed) return old
    return { id: old?.id ?? makeId(), name, link: 'unknown' }
  })
  const nextSlot = { name: slot.name, type, portIds: attached.map(port => port.id) }
  return { ...device, slots: device.slots.map(item => item === slot ? nextSlot : item), ports: [...ports, ...attached] }
}
