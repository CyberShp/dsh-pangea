import { arrayDisplayDevice, observedLink, observedState, pendingArrayPorts, placeDoradoGroup } from './dorado-discovery.js'
import { arrayMacText, arrayPortChip } from './dorado-editor.js'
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
  const display = arrayDisplayDevice(d)
  const unreported = display.ports.length - d.ports.length
  const review = new Set((stamp?.unresolvedPorts || []).map(p => p.slotPort))
  const logged = stamp?.controllers || []
  const byController = new Map()
  const partial = new Set()
  function controller(id) {
    if (!byController.has(id)) byController.set(id, { online: 0, named: 0, down: [], reported: 0, unconfirmed: new Set() })
    return byController.get(id)
  }
  logged.forEach(controller)
  const totals = { up: 0, down: 0, empty: 0, unknown: 0, placed: 0 }
  let named = 0, stale = 0, unobserved = 0
  let issues = ''
  if (stamp?.collectedAt && !stamp.failedAt) {
    // Only a fresh report can assert LINK_DOWN. A card's advertised width,
    // a missing NIC mapping and a missing wire say nothing about its LEDs.
    const slots = slotNames(display)
    const owners = new Map((display.slots || []).map(s => [s.name, s.observed?.controller || /^([A-D])\.IOM/.exec(s.name)?.[1]]))
    const confirmedDown = new Set()
    function add(p, port) {
      const id = p.slotPort[0]
      const counts = controller(id)
      counts.reported++
      const link = observedState(p.linkStatus)
      if (link === 'unknown' || review.has(p.slotPort)) partial.add(id)
      totals[link]++
      if (port) totals.placed++
      if (link === 'down') {
        confirmedDown.add(p.slotPort)
        counts.down.push({ slotPort: p.slotPort, nic: p.nic, reportedName: p.reportedName, portId: p.portId,
          mac: p.mac, ifconfigMac: p.ifconfigMac, review: review.has(p.slotPort),
          name: port ? fullPortName(port.name, slots.get(port.id)) : '' })
      }
      if (link !== 'up') return
      counts.online++
      if (logged.includes(id) && p.nic) { counts.named++; named++ }
    }
    for (const port of display.ports) {
      if (port.observed?.collectedAt === stamp.collectedAt) add(port.observed, port)
      else if (port.observed) {
        partial.add(port.observed.slotPort[0])
        stale++
      } else if (slots.has(port.id)) {
        partial.add(owners.get(slots.get(port.id)))
        if (!port.displayOnly) unobserved++
      }
    }
    for (const p of pending) add(p)
    // A report can include other controllers. Unparsed positions are hints only,
    // never observations, and must not inflate the port or DOWN counts.
    const reports = stamp.portReports || []
    for (const report of reports) {
      const positions = report.unparsedDownSlots || []
      for (const position of positions) {
        if (confirmedDown.has(position)) continue
        controller(position[0]).unconfirmed.add(position)
        partial.add(position[0])
      }
      if (!report.parsed || report.invalid + report.conflicts > positions.length) partial.add(report.controller)
    }
    const missing = logged.filter(id => !controller(id).reported || (reports.length && !reports.some(r => r.controller === id && r.parsed)))
    missing.forEach(id => partial.add(id))
    const staleCards = (d.slots || []).filter(s => s.observed && s.observed.collectedAt !== stamp.collectedAt)
    for (const slot of staleCards) partial.add(slot.observed.controller)
    if ((stamp.portCoverageIncomplete || stamp.disputed) && !partial.size) logged.forEach(id => partial.add(id))
    const unbound = stamp.profiles?.filter(p => !p.controller).length
    const unconfirmed = [...byController.values()].reduce((n, group) => n + group.unconfirmed.size, 0)
    issues = [arrayScanIssues(stamp, unreported, unconfirmed),
      missing.length && missing.join('/') + ' 控未采到完整端口记录',
      unbound && unbound + ' 条连接未确认登录控',
      unobserved && unobserved + ' 个已登记端口未采集',
      stale && stale + ' 个历史端口未确认', staleCards.length && staleCards.length + ' 张历史卡件未确认',
      totals.unknown && totals.unknown + ' 个端口链路状态未知'].filter(Boolean).join(' · ')
  }
  const login = (stamp?.failedAt ? '上次登录控 ' : '登录控 ') + (logged.join('/') || '未确认')
  const placement = (stamp?.unplaced?.length || 0) + ' 处待定位' + (review.size ? ' · ' + review.size + ' 口待核对' : '')
  const noDown = issues || !stamp?.collectedAt || stamp.failedAt || !(totals.placed + pending.length) ? '未确认' : '本次未发现'
  return { pending, unreported, byController, logged, login, totals, issues, noDown, partial,
    summary: login + ' · ' + placement + ' · 在线且有网卡名 ' + named + ' 口' }
}

export function arrayControllerRows(h, inventory, compact = false) {
  return [...inventory.byController].map(([ctrl, { online, named, down, unconfirmed }]) => {
    if (compact && !down.length && !unconfirmed.size) return null
    const label = ctrl + ' 控 · LINK_DOWN ' + (down.length ? down.length + ' 口' :
      inventory.logged.includes(ctrl) && !inventory.partial.has(ctrl) ? '本次未发现' : '未确认')
    const info = inventory.logged.includes(ctrl)
      ? '在线口中已匹配网卡名 ' + named + ' 口' + (online > named ? '，其余在线口请展开查看原因' : '')
      : '未登录，仅有其他控制器的回显，请检查该控连接并重新采集'
    return h('div', { key: ctrl, className: 'md-scan-ctrl' },
      label, !compact && ' · 在线 ' + online + ' 口 · ' + info,
      unconfirmed.size > 0 && h('div', null, '发现断链标记，以下位置待核对 · ' + [...unconfirmed].join('、')),
      down.length > 0 && h('ul', { className: 'md-down-list', 'aria-label': label, tabIndex: 0 },
        down.map(({ slotPort, name, nic, reportedName, portId, review, mac, ifconfigMac }) => h('li', { key: slotPort },
          h('b', null, name || slotPort),
          h('small', null, [name ? slotPort : review ? '待核对' : '待定位',
            nic || (reportedName && 'Name ' + reportedName), !compact && portId && 'ID ' + portId].filter(Boolean).join(' · ')),
          !compact && portId && h('small', null, 'MAC ' + arrayMacText({ mac, ifconfigMac }))))))
  })
}

export function arrayScanIssues(stamp, unreported = 0, unconfirmed) {
  if (!stamp || stamp.failedAt) return ''
  const reports = stamp.portReports || []
  const invalid = reports.reduce((n, row) => n + row.invalid, 0)
  const conflicts = reports.reduce((n, row) => n + row.conflicts, 0)
  unconfirmed ??= new Set(reports.flatMap(row => row.unparsedDownSlots || [])).size
  return [unreported && '另有 ' + unreported + ' 口未采集',
    unconfirmed && unconfirmed + ' 个位置的断链标记未确认',
    invalid && invalid + ' 条记录未识别', conflicts && conflicts + ' 处端口回显冲突',
    stamp.disputed && stamp.disputed + ' 处跨控回显不一致',
    stamp.unresolvedPorts?.length && stamp.unresolvedPorts.length + ' 口归属待核对',
    stamp.portCoverageIncomplete && '端口采集不完整，直连探测命中仅作候选'].filter(Boolean).join(' · ')
}

export function scanSummary(d, inventory = arrayInventory(d)) {
  const stamp = d.discovery
  if (!stamp) return ''
  if (stamp.failedAt) return '采集失败 · 端口状态未知 · 断链数未确认 · ' + inventory.summary
  const cards = (d.slots || []).filter(s => s.observed?.collectedAt === stamp.collectedAt).length
  const { up, down, empty, unknown, placed } = inventory.totals
  const { issues } = inventory
  return inventory.login + ' · 已定位 ' + cards + ' 张卡、' + placed + ' 口' +
    (stamp.unplaced?.length ? ' · ' + stamp.unplaced.length + ' 处待定位（' + (inventory.pending.length - (stamp.unresolvedPorts?.length || 0)) + ' 口）' : '') +
    ' · 本次合计 ' + up + ' 亮 / ' + (down ? down + ' 灭' : '断链' + inventory.noDown) + ' / ' + unknown + ' 未知' +
    (empty ? ' / ' + empty + ' 空口' : '') +
    (issues ? ' · ' + issues : '')
}

function scanResult(h, device) {
  const inventory = arrayInventory(device)
  const failed = device.discovery.failedAt
  const reports = device.discovery.portReports
  const issue = inventory.issues
  const className = failed ? 'md-scan-warn' : issue ? 'md-scan-result md-scan-warn' : 'md-scan-result'
  return h('div', { className, role: 'status' },
    scanSummary(device, inventory),
    !failed && !!reports?.length && h('div', { className: 'md-scan-ctrl' },
      reports.map(r => r.controller + ' 控回显 ' + r.read + ' 条，解析 ' + r.parsed + ' 条').join(' · ') +
      ' · 合并后 ' + (inventory.totals.placed + inventory.pending.length) + ' 个物理口'),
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
    !device.discovery.failedAt && !!device.discovery.unresolvedPorts?.length && h('div', { className: 'md-scan-warn' },
      h('strong', null, '端口归属待核对'),
      h('p', null, '历史端口与实测槽位冲突。保留原接线，下列回显不参与自动接线。'),
      h('div', { className: 'md-port-tags' }, device.discovery.unresolvedPorts.map(p => arrayPortChip(h, device, {
        id: p.slotPort, name: p.slotPort, review: true, observed: { ...p, collectedAt: device.discovery.collectedAt },
      })))),
    unplacedRows(h, device, model, disabled, change, setError))
}
