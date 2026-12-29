import { arrayDisplayDevice, observedLink, observedState, pendingArrayPorts, placeDoradoGroup } from './dorado-discovery.js'
import { arrayPortChip } from './dorado-editor.js'
import { fullPortName, slotNames } from './manual-slots.js'

export const discoveryCss = `
  .mt-devices .md-scan { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; overflow-wrap:anywhere; }
  .mt-devices .md-scan .md-field { flex:1 1 220px; }
  .mt-devices .md-scan .md-row { align-items:end; }
  .mt-devices .md-scan details { padding:7px 10px; border-radius:7px; background:#f4f7f6; font-size:13px; }
  .mt-devices .md-scan summary { cursor:pointer; }
  .mt-devices .md-scan .md-peer { display:flex; align-items:center; gap:6px; margin-top:7px; }
  .mt-devices .md-scan-result { color:#195f52; padding:9px 12px; background:#eaf6f1; border-radius:6px; font-size:13px; }
  .mt-devices .md-scan-warn { color:#824b10; background:#fff4df; padding:8px 10px; font-size:13px; border-radius:6px; }
  .mt-devices .md-unplaced { display:grid; gap:6px; padding:9px 0; }
  .mt-devices .md-scan-ctrl { min-width:0; margin-top:6px; line-height:1.7; }
  .mt-devices .md-down-list { display:flex; flex-wrap:wrap; gap:5px; margin:4px 0; padding:0;
    max-height:145px; overflow:auto; scrollbar-width:thin; list-style:none; }
  .mt-devices .md-down-list li { display:flex; gap:2px 8px; align-items:baseline; flex-wrap:wrap; max-width:100%;
    border:1px solid var(--md-edge,#d8e1eb); background:var(--md-surface,white); color:var(--md-ink,#27394b);
    font:12px/1.6 ui-monospace,monospace; padding:3px 7px; border-radius:5px; overflow-wrap:anywhere; }
  .mt-devices .md-down-list small { font-size:12px; line-height:1.5; color:var(--md-dim,#576a7d); }
  .md-library .md-scan-ctrl { color:var(--md-dim); font-size:12px; margin-top:2px; }
  .md-library .md-down-list { max-height:86px; }
`

export function arrayInventory(d) {
  const stamp = d.discovery
  const pending = pendingArrayPorts(d)
  const unreported = arrayDisplayDevice(d).ports.length - d.ports.length
  const logged = stamp?.controllers || []
  const empty = () => ({ online: 0, named: 0, down: [] })
  const byController = new Map(logged.map(id => [id, empty()]))
  const totals = { up: 0, down: 0, empty: 0, unknown: 0, placed: 0 }
  let named = 0
  if (stamp?.collectedAt && !stamp.failedAt) {
    // Only a fresh report can assert LINK_DOWN. A card's advertised width,
    // a missing NIC mapping and a missing wire say nothing about its LEDs.
    const slots = slotNames(d)
    function add(p, port) {
      const id = p.slotPort[0]
      if (!byController.has(id)) byController.set(id, empty())
      const counts = byController.get(id)
      const link = observedState(p.linkStatus)
      totals[link]++
      if (port) totals.placed++
      if (link === 'down') {
        counts.down.push({ slotPort: p.slotPort, nic: p.nic,
          name: port ? fullPortName(port.name, slots.get(port.id)) : '' })
      }
      if (link !== 'up') return
      counts.online++
      if (logged.includes(id) && p.nic) { counts.named++; named++ }
    }
    for (const port of d.ports) {
      if (port.observed?.collectedAt === stamp.collectedAt) add(port.observed, port)
    }
    for (const p of pending) add(p)
  }
  const login = (stamp?.failedAt ? '上次登录控 ' : '登录控 ') + (logged.join('/') || '未确认')
  const placement = (stamp?.unplaced?.length || 0) + ' 处待定位'
  return { pending, unreported, byController, logged, login, totals,
    summary: login + ' · ' + placement + ' · 在线且有网卡名 ' + named + ' 口' }
}

export function arrayControllerRows(h, inventory, compact = false) {
  return [...inventory.byController].map(([ctrl, { online, named, down }]) => {
    if (compact && !down.length) return null
    const label = ctrl + ' 控 · LINK_DOWN ' + down.length + ' 口'
    const info = inventory.logged.includes(ctrl)
      ? '已匹配网卡名 ' + named + ' 口' + (online > named ? '，其余在线口请展开查看原因' : '')
      : '未登录，仅有其他控制器的回显，请检查该控连接并重新采集'
    return h('div', { key: ctrl, className: 'md-scan-ctrl' },
      label, !compact && ' · 在线 ' + online + ' 口 · ' + info,
      down.length > 0 && h('ul', { className: 'md-down-list', 'aria-label': label, tabIndex: 0 },
        down.map(({ slotPort, name, nic }) => h('li', { key: slotPort },
          h('b', null, name || slotPort),
          h('small', null, [name ? slotPort : '待定位', nic].filter(Boolean).join(' · '))))))
  })
}

export function scanSummary(d, inventory = arrayInventory(d)) {
  const stamp = d.discovery
  if (!stamp) return ''
  if (stamp.failedAt) return '采集失败 · 端口状态未知 · ' + inventory.summary
  const cards = (d.slots || []).filter(s => s.observed?.collectedAt === stamp.collectedAt).length
  const { up, down, empty, unknown, placed } = inventory.totals
  return inventory.login + ' · 已定位 ' + cards + ' 张卡、' + placed + ' 口' +
    (stamp.unplaced?.length ? ' · ' + stamp.unplaced.length + ' 处待定位（' + inventory.pending.length + ' 口）' : '') +
    ' · 本次合计 ' + up + ' 亮 / ' + down + ' 灭 / ' + unknown + ' 未知' +
    (empty ? ' / ' + empty + ' 空口' : '') +
    (inventory.unreported ? ' · 按规格另有 ' + inventory.unreported + ' 口未采集' : '') +
    (stamp.portCoverageIncomplete ? ' · 端口采集不完整，直连探测命中仅作候选' : '')
}

function scanResult(h, device) {
  const inventory = arrayInventory(device)
  const failed = device.discovery.failedAt
  return h('div', { className: failed || device.discovery.portCoverageIncomplete ? 'md-scan-warn' : 'md-scan-result', role: 'status' },
    scanSummary(device, inventory),
    !failed && device.discovery.profiles?.length > 0 && h('div', null,
      device.discovery.profiles.map((p, i) => '连接 ' + (i + 1) + ' → ' + (p.controller ? p.controller + ' 控' : '登录控未确认')).join(' · ')),
    !failed && arrayControllerRows(h, inventory))
}

function unplacedRows(h, device, model, disabled, change, setError) {
  const pending = device.discovery?.unplaced
  if (!pending?.length || device.discovery.failedAt) return null
  const matrix = model.layout === 'matrix'
  const occupied = new Set(device.ports.filter(p => p.observed).map(p => p.id))
  const choices = matrix ? device.slots.filter(s => !s.observed && !s.portIds.some(id => occupied.has(id))) : []
  return h('details', { open: true },
    h('summary', null, '待定位的槽位 · ' + pending.length),
    h('p', { className: 'md-muted' }, matrix ? '按实物选择对应的 H/L 槽位，后续采集会沿用已确认的位置。'
      : '当前机型中找不到这些槽位，请核对机型和控制器连接。'),
    pending.map(g => h('div', { className: 'md-unplaced', key: g.source },
      h('div', { className: 'md-row' },
        h('strong', null, [g.source, g.card?.model, g.card?.runningState].filter(Boolean).join(' · ')),
        matrix && h('label', { className: 'md-field' }, h('select', {
          'aria-label': g.source + ' 对应实物槽位', disabled, value: '', onChange: e => {
            try { change(placeDoradoGroup(device, g.source, e.target.value)) }
            catch (error) { setError(error.message) }
          },
        }, h('option', { value: '', disabled: true }, '选择 H/L 槽位'),
        choices.map(s => h('option', { key: s.name, value: s.name }, s.name + (s.type ? ' · ' + s.type : '')))))),
      !g.ports.length && h('span', { className: 'md-muted' }, '未采到端口'),
      h('div', { className: 'md-port-tags' }, g.ports.map(p => arrayPortChip(h, device, {
        id: p.slotPort, name: p.slotPort, link: observedLink(p.linkStatus), observed: { ...p, collectedAt: device.discovery.collectedAt },
      }))))))
}

export function doradoPreview(h, device, model, disabled, change, setError) {
  return h('div', { className: 'md-column' },
    scanResult(h, device),
    unplacedRows(h, device, model, disabled, change, setError))
}
