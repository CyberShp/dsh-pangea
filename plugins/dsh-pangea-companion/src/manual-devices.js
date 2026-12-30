import { waitMark } from './verification-motion.js'
import { createDeviceConnection } from './device-connection.js'
import { createPeerEditor, createSwitchPreview, switchEditorCss } from './switch-discovery-view.js'
import { manualSwitchPorts, physicalMac, scanSwitch } from './switch-discovery.js'
import { createHostHardware, hostHardwareStyle } from './host-hardware.js'
import { hasHostPanel, hostModelOptions, hostProfile } from './host-panel.js'
import { hostPanelStyle } from './host-panel-style.js'
import { locatorStyle } from './host-locate.js'
import { hostInterfaceText, hostScanSummary, manualHostPorts, scanHost } from './host-discovery.js'
import { createProfileImport } from './host-discovery-view.js'
import { verificationDeviceArt } from './verification-device-art.js'
import { deskIcon } from './verification-workspace-ui.js'
import { deviceSlots } from './manual-slots.js'
import { deviceRemovalMessage, planDeviceRemoval } from './manual-wiring.js'
import { doradoModels, doradoProfile } from './dorado-catalog.js'
import { createDoradoEditor, displayPortLink, doradoEditorCss, fitDorado, portState } from './dorado-editor.js'
import { observedState, scanDorado } from './dorado-discovery.js'
import { arrayControllerRows, arrayInventory, doradoPreview, discoveryCss, scanSummary } from './dorado-discovery-view.js'

const kinds = { host: '主机', array: '阵列', switch: '交换机' }
const legacyHostModels = { '2288H': 'FusionServer Pro', TaiShan: 'TaiShan', DP: 'DP' }
function hostTitle(device) {
  if (hasHostPanel(device)) return hostProfile(device).label
  if (!device.model || device.model === 'auto') return '通用主机'
  return Object.hasOwn(legacyHostModels, device.model) ? legacyHostModels[device.model] : device.model
}
const linkLabels = { unknown: '未知', up: 'Link Up', down: 'Link Down' }
const libraryFilters = { attention: '需关注', diff: '接线不符', failed: '采集失败', stale: '历史数据', unplaced: '待定位',
  linkDown: '含 Down 端口', down: '已接线口 Down', unused: '未组网' }
const scanDate = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const templates = {
  host: { model: 'auto', prefix: 'eth', start: '0' },
  array: { model: 'OceanStor', prefix: 'A.IOM0.P', start: '0' },
  switch: { model: '', prefix: '', start: '01' },
}
const discoveryField = { host: 'hostDiscovery', array: 'discovery', switch: 'switchDiscovery' }
const scanLabels = { host: '采集主机信息', array: '采集卡件和端口', switch: '采集端口' }

function manualInventory(draft) {
  const device = { ...draft, connectionIds: [] }
  delete device[discoveryField[device.kind]]
  if (device.kind === 'host') device.ports = manualHostPorts(device.ports)
  if (device.kind === 'switch') device.ports = manualSwitchPorts(device.ports)
  if (device.kind === 'array') {
    device.slots = device.slots.map(({ observed, ...slot }) => ({
      ...slot, type: slot.portIds.length ? (slot.type || '').slice(0, 64) : '',
    }))
    device.ports = device.ports.map(({ observed, ...p }) => observed ? { ...p, link: 'unknown' } : p)
  }
  return device
}

function sameSources(scan, profiles) {
  const sources = scan?.profiles || (scan?.profile ? [scan.profile] : [])
  return sources.length === profiles.length && sources.every(p => profiles.some(v => v.id === p.id && v.ip === p.ip))
}

// Keep inventory and wiring separate. A spare Down socket is normal, and a
// retained historical reading is never evidence of a current Link Up.
function libraryEntry(device, refs, conflicts) {
  const scan = device.hostDiscovery || device.discovery || device.switchDiscovery
  const failed = !!scan?.failedAt
  const inventory = deviceSlots(device)
  const cards = inventory.filter(s => s.observed || s.portIds.length).length
  const wired = new Set()
  for (const group of refs) {
    for (const { a, b } of group.links) {
      if (a.deviceId === device.id) wired.add(a.portId)
      if (b.deviceId === device.id) wired.add(b.portId)
    }
  }
  const array = device.kind === 'array' && arrayInventory(device)
  const pending = array?.pending || []
  const counts = { up: 0, down: 0, empty: 0, unreported: array?.unreported || 0, stale: 0, unknown: 0 }
  let wiredDown = 0
  for (const p of device.ports) {
    const state = portState(device, p)
    counts[state]++
    if (state === 'down' && wired.has(p.id)) wiredDown++
  }
  for (const p of pending) counts[failed ? 'unknown' : observedState(p.linkStatus)]++
  const { stale } = counts
  const staleCards = !failed && device.discovery && inventory.filter(s => s.observed && s.observed.collectedAt !== scan.collectedAt).length
  const unplaced = device.discovery?.unplaced?.length || device.discovery?.unresolvedPorts?.length || 0
  const diff = conflicts.get(device.id) || 0
  const issues = [
    failed && '采集失败 · 端口状态未知',
    array?.issues,
    diff && '当前组网 · ' + diff + ' 条接线不符', wiredDown && wiredDown + ' 个已接线口 Down',
    !array && stale && stale + ' 个历史端口未确认',
  ].filter(Boolean)
  return { device, refs, scan, counts, array, cards, slots: inventory.length, issues,
    flags: { attention: !!(issues.length || unplaced), diff: !!diff, failed, stale: !!(stale || staleCards), unplaced: !!unplaced,
      linkDown: counts.down > 0, down: !!wiredDown, unused: !refs.length } }
}

export function manualDeviceImage(h, device) {
  const className = 'mt-device-image'
  const template = hasHostPanel(device) ? hostProfile(device).id : ''
  const art = template === 'TS200-2280' ? 'TaiShan' : template === '2288H-V6' ? '2288H' :
    !template && Object.hasOwn(legacyHostModels, device.model) ? device.model : null
  const image = device.kind === 'array' ? verificationDeviceArt.OceanStor
    : device.kind === 'host' && art ? verificationDeviceArt[art] : null
  if (image) return h('img', { className, src: image.src, alt: image.model + ' 系列示意图', draggable: false })
  // Unidentified hardware uses an illustration, never a guessed vendor model.
  return h('svg', { className, role: 'img', 'aria-label': kinds[device.kind] + '示意图', viewBox: '0 0 200 54' },
    h('path', { fill: '#b6c0c6', d: 'M5 18 35 4h159l-12 14Z' }),
    h('path', { fill: '#cdd6db', d: 'M8 17 35 4h159l-7 7Z' }),
    h('path', { fill: '#697682', d: 'M182 18 194 4v29l-12 13Z' }),
    h('rect', { x: 5, y: 18, width: 177, height: 28, rx: 1.6, fill: '#2d3940' }),
    h('path', { stroke: '#8997a2', d: 'M7 19h174M7 44h173' }),
    h('path', { stroke: '#414d54', strokeWidth: 10, d: 'M6 25h175' }),
    Array.from({ length: 14 }, (_, i) => h('path', { key: i, transform: 'translate(' + (19 + i * 10 + 3 * Math.floor(i / 4)) + ' 23)',
      fill: '#1d3555', stroke: '#8997a2', d: 'M0 0h8v8H0zm0 10h8v8H0zM1 6h6m-6 10h6' })),
    h('path', { stroke: '#b7c4ca', strokeWidth: 2, d: 'M9 24h5m-5 4h5m159 9h5' }))
}

const id = () => globalThis.crypto.randomUUID()
const keyOf = name => name.trim().toLowerCase()
const series = (prefix, start, count) => Array.from({ length: count }, (_, index) => ({
  id: id(), link: 'unknown', name: prefix + String(Number(start) + index).padStart(start.length, '0'),
}))

function newDevice(kind, manual = false) {
  if (kind === 'array' && !manual) return { id: id(), name: '', kind, model: '', address: '', ports: [], slots: [] }
  const { model, prefix, start } = templates[kind]
  const device = { id: id(), name: '', kind, model, address: '', ports: series(prefix, start, 4) }
  return { ...device, slots: deviceSlots(device) }
}

function nextSlotName(device) {
  const prefix = { array: 'A.IOM', host: 'NIC', switch: 'Slot' }[device.kind]
  const used = new Set(device.slots.map(slot => keyOf(slot.name)))
  let i = 0
  while (used.has(keyOf(prefix + i))) i++
  return prefix + i
}

function validate(device, devices) {
  if (device.switchDiscovery && device.address !== device.switchDiscovery.profile.ip) return '请通过交换机 SSH 连接修改管理地址，或转为手动维护'
  if (device.hostDiscovery && device.address !== device.hostDiscovery.profile.ip) return '主机管理地址已更改，请重新采集或转为手动端口'
  if (!device.name) return '请填写设备名称'
  if (devices.some(item => item.id !== device.id && keyOf(item.name) === keyOf(device.name))) return '设备名称已存在，请换一个名称'
  if (/[\s/\\@?#]/.test(device.address)) return '管理地址只填写 IP 或主机名，请去掉账号、路径和空格'
  if (!device.ports.length && !device.connectionIds?.length && !doradoProfile(device) && !device.hostDiscovery?.cards?.length) return device.kind === 'array' ? '请选择阵列机型或添加端口' : '请至少保留一个端口'
  const names = new Set()
  for (const [index, port] of device.ports.entries()) {
    if (port.peerMac && !physicalMac(port.peerMac)) return '请检查 ' + port.name + ' 的物理 MAC 地址'
    if (!port.name) return '请填写第 ' + (index + 1) + ' 个端口的名称'
    if (port.name.length > 96) return '端口名称不能超过 96 个字符'
    if (names.has(keyOf(port.name))) return '端口名称重复，请检查 ' + port.name
    names.add(keyOf(port.name))
  }
  return ''
}

function nextRange(device, bank, slot) {
  const last = bank.at(-1)?.name.trim()
  const number = last?.match(/(\d+)$/)
  if (!number || number[1].length > 6) {
    const { prefix, start } = slot ? { prefix: slot.name + '.P', start: '0' } : templates[device.kind]
    const used = new Set(device.ports.map(port => keyOf(port.name)))
    let next = Number(start)
    while (used.has(keyOf(prefix + String(next).padStart(start.length, '0')))) next++
    return { prefix, start: String(next).padStart(start.length, '0'), count: '4' }
  }
  const start = String(Number(number[1]) + 1).padStart(number[1].length, '0')
  return { prefix: last.slice(0, number.index), start, count: '4' }
}

const css = doradoEditorCss + discoveryCss + hostPanelStyle + hostHardwareStyle + locatorStyle + `
  .mt-devices { flex:1; min-height:0; min-width:0; overflow:auto; color:var(--pangea-ink,#1d3555); font-variant-numeric:tabular-nums; scrollbar-width:thin; background:var(--pangea-canvas,#f2f4f9); container-type:inline-size; }
  .mt-devices * { box-sizing:border-box; }
  .mt-devices .md-page { max-width:var(--vd-page-width,1680px); margin:auto; padding:clamp(14px,2.2cqw,28px); }
  @container (min-width:1200px) {
    .mt-devices .md-page { padding-inline:24px; }
  }
  .mt-devices .md-row { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  .mt-devices .md-between { justify-content:space-between; }
  .mt-devices .md-filters { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:16px; }
  .mt-devices .md-filters :is(input,select) { min-width:0; min-height:36px; font:inherit; font-size:13px; border:1px solid #d4dfe8; background:white; padding:6px 10px; border-radius:7px; color:#233d54; }
  .mt-devices .md-search { position:relative; display:flex; flex:1 1 165px; max-width:480px; align-items:center; min-width:0; color:#74899c; }
  .mt-devices .md-search .vd-icon { position:absolute; left:11px; pointer-events:none; }
  .mt-devices .md-filters input { width:100%; padding-inline-start:34px; }
  .mt-devices .md-filters input::placeholder,.mt-devices .md-card input::placeholder { color:#778a9c; }
  .mt-devices .md-filters :is(input,select):focus-visible,.mt-devices :is(button,summary):focus-visible {
    outline:2px solid var(--pangea-blue,#0868ee); outline-offset:2px;
  }
  .mt-devices .md-heading .md-count { min-width:28px; text-align:center; color:#4d657c; background:#e5edf4; padding:2px 8px; border-radius:6px; }
  .mt-devices .md-basic { gap:15px; }
  .mt-devices .md-basic-title { display:flex; align-items:center; gap:8px; font-size:15px; font-weight:600; }
  .mt-devices .md-basic-title svg { color:var(--pangea-blue,#0868ee); }
  .mt-devices .md-filters select { width:auto; flex:0 1 128px; }
  .mt-devices .md-import { margin:0 auto 18px; max-width:840px; }
  .mt-devices .md-migration-row { padding:10px 12px; border-radius:7px; background:var(--pangea-canvas,#f2f4f9); font-size:13px; overflow-wrap:anywhere; }
  .mt-devices .md-migration-row select { max-width:100%; flex:1 1 175px; }
  .mt-devices .md-migration-warn { color:#875212; }
  .mt-devices .md-import-rows { display:grid; grid-template-columns:minmax(0,1fr); gap:7px; max-height:32vh; overflow:auto; }
  .mt-devices .md-import-rows button { justify-content:flex-start; white-space:normal; text-align:left; overflow-wrap:anywhere; }
  .mt-devices .md-import-rows .md-tag { flex:none; }
  .mt-devices .md-host-scan { overflow-wrap:anywhere; border-top:1px solid #e2eaf0; padding-top:14px; }
  .mt-devices .md-host-scan .md-row { gap:6px; }
  .mt-devices .md-host-scan .md-use { padding-inline:9px; }
  .mt-devices .md-host-scan .md-muted { line-height:1.85; }
  .mt-devices .md-scan-log { display:flex; flex-direction:column; align-items:flex-start; }
  .mt-devices .md-host-scan .md-muted .md-light { padding:2px 0; min-height:24px; margin-top:4px; font-size:12px; color:var(--pangea-link,#075fd4); }
  .mt-devices .md-host-info { grid-column:1/-1; overflow-wrap:anywhere; margin-top:-5px; }
  .mt-devices .md-logical { padding:9px; border-radius:7px; background:var(--pangea-canvas,#f2f4f9); font-size:13px; }
  .mt-devices .md-logical summary, .mt-devices .md-changes summary { cursor:pointer; }
  .mt-devices .md-changes { padding:7px 10px; background:var(--pangea-blue-soft,#e9f2ff); color:var(--pangea-link,#075fd4); border-radius:7px; font-size:12px; overflow-wrap:anywhere; }
  .mt-devices .md-changes ul { margin:6px 0 0; padding:0; max-height:150px; overflow:auto; list-style:none; }
  .mt-devices .md-changes li { padding:6px 0; border-top:1px solid #d8e8eb; line-height:1.55; }
  .mt-devices .md-changes strong { display:block; }
  .mt-devices .md-logical .md-row { padding-top:6px; overflow-wrap:anywhere; }
  .mt-devices .md-heading { margin-bottom:18px; }
  .mt-devices .md-heading h3 { letter-spacing:-.3px; font-size:21px; color:var(--pangea-ink,#1d3555); }
  .mt-devices :is(h3,h4) { margin:0; font-size:15px; font-weight:600; line-height:1.5; }
  .mt-devices .md-muted { color:#5c7186; font-size:12px; line-height:1.6; font-weight:400; }
  .mt-devices .md-card { min-width:0; border-radius:11px; border:1px solid #dbe4ec; background:#fff; box-shadow:0 2px 5px #17344b06; padding:20px; }
  .mt-devices .md-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; font:inherit; font-size:13px; font-weight:540; min-height:34px; padding:6px 12px; border:1px solid #cfdce5; background:#fff; border-radius:7px; color:#30485d; white-space:nowrap; cursor:pointer; }
  .mt-devices .md-btn.md-light { background:transparent; border-color:transparent; color:#5c7186; padding-inline:6px; }
  .mt-devices .md-btn.md-use { background:var(--pangea-blue-soft,#e9f2ff); color:var(--pangea-link,#075fd4); border-color:#b8d2fb; }
  .mt-devices .md-btn.md-danger { color:#ab3e34; }
  .mt-devices .md-btn.md-primary { background:var(--pangea-blue,#0868ee); border-color:var(--pangea-blue,#0868ee); color:#fff; padding-inline:16px; }
  .mt-devices .md-btn:enabled:hover { border-color:#87b2f5; background:var(--pangea-blue-soft,#e9f2ff); color:var(--pangea-link,#075fd4); }
  .mt-devices .md-btn.md-primary:enabled:hover { color:#fff; background:var(--pangea-blue-hover,#0759d1); }
  .mt-devices .md-btn.md-danger:enabled:hover { border-color:#e6b8b3; background:#fdf0ef; color:#962e24; }
  .mt-devices :is(button,input,select):disabled { opacity:.5; cursor:default; }
  .mt-devices .md-alert { color:#a33126; padding:8px 12px; border-radius:7px; background:#fff0ee; font-size:13px; overflow-wrap:anywhere; margin-bottom:10px; }
  .mt-devices .md-tag { display:inline-flex; align-items:center; gap:5px; color:var(--pangea-link,#075fd4); background:var(--pangea-blue-soft,#e9f2ff); border-radius:5px; padding:3px 8px; font-size:12px; font-weight:550; }
  .mt-devices .mt-device-image { width:100%; object-fit:contain; max-width:225px; height:74px; display:block; margin:0 auto; }
  .mt-devices.md-library {
    --md-surface:light-dark(#fff,#19212b); --md-ink:light-dark(var(--pangea-ink,#1d3555),#e8eef6); --md-dim:light-dark(#566875,#b1c2d1);
    --md-edge:light-dark(var(--pangea-line,#dce2ed),#374652); --md-bg:light-dark(var(--pangea-canvas,#f2f4f9),#1d3555); --md-teal:light-dark(var(--pangea-link,#075fd4),#6bd6c2);
    --md-tint:light-dark(var(--pangea-blue-soft,#e9f2ff),#173834); --md-error:light-dark(#b02f3a,#ff979f); --md-amber:light-dark(#9c480c,#ffb562);
    color:var(--md-ink); background:var(--md-bg);
  }
  .md-library .md-heading h3 { font-size:18px; color:inherit; }
  .md-library .md-muted,.md-library .md-filters input::placeholder { color:var(--md-dim); }
  .md-library .md-heading .md-count { background:var(--md-surface); color:var(--md-dim); }
  .md-library .md-grid { background:var(--md-surface); border:1px solid var(--md-edge); border-radius:12px; }
  .md-library .md-item { display:grid; align-items:center; grid-template-columns:minmax(0,1.5fr) minmax(0,1.1fr) minmax(0,.8fr) 144px; gap:14px; padding:14px 18px; overflow-wrap:anywhere; }
  .md-library .md-item+.md-item { border-top:1px solid var(--md-edge); }
  .md-library .md-item:is(:focus-within,:hover) { background:color-mix(in srgb,var(--md-tint) 35%,transparent); }
  .md-library .md-hardware { display:grid; grid-template-columns:clamp(62px,8cqw,104px) minmax(0,1fr); align-items:center; gap:14px; }
  .md-library .md-item .mt-device-image { height:42px; }
  .md-library .md-item h4 { font-size:14px; font-weight:630; }
  .md-library .md-identity { display:grid; }
  .md-library .md-address { font:12px/1.5 ui-monospace,"Cascadia Mono",monospace; color:var(--md-dim); }
  .md-library .md-readout { min-width:0; display:grid; gap:3px; }
  .md-library .md-status { display:flex; align-items:center; gap:8px; font-size:13px; line-height:1.6; }
  .md-library .md-status[data-tone=error] { color:var(--md-error); font-weight:600; }
  .md-library .md-status[data-tone=warning] { color:var(--md-amber); font-weight:600; }
  .md-library .md-changes { padding:0; color:var(--md-teal); background:transparent; }
  .md-library .md-changes li { border-color:var(--md-edge); }
  .md-library .md-belongs { min-width:0; }
  .md-library .md-belongs .md-btn { max-width:100%; white-space:normal; text-align:left; }
  .md-library .md-belongs svg { flex:none; }
  .md-library .md-belongs select { font:inherit; max-width:100%; min-height:32px; padding:4px 8px; border:1px solid; border-radius:7px; cursor:pointer; text-overflow:ellipsis; }
  .md-library .md-filters :is(input,select),.md-library .md-belongs select,.md-library .md-btn:not(.md-primary):not(.md-light) { background:var(--md-surface); color:var(--md-ink); border-color:var(--md-edge); }
  .md-library .md-btn.md-light { color:var(--md-dim); }
  .md-library .md-btn.md-open,.md-library .md-belongs .md-btn.md-use { color:var(--md-teal); background:transparent; border-color:transparent; padding-inline:4px; }
  .md-library .md-btn.md-retry:not(.md-primary):not(.md-light) { color:var(--md-error); margin-left:auto; }
  .md-library .md-btn:enabled:hover:not(.md-primary) { color:var(--md-teal); background:var(--md-tint); border-color:var(--md-edge); }
  .md-library .md-btn.md-danger:not(.md-primary):not(.md-light) { color:var(--md-error); }
  .md-library .md-visually-hidden { position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden; }
  .mt-devices .md-form-bottom .md-join { max-width:100%; overflow-wrap:anywhere; white-space:normal; }
  .mt-devices .md-led { display:inline-block; width:8px; height:8px; border-radius:50%; border:1px solid #90a2b3; flex:none; }
  .mt-devices .md-led[data-link=up] { background:#169665; border-color:#169665; box-shadow:0 0 0 3px #e1f5eb; }
  .mt-devices .md-led[data-link=down] { background:#768da4; border-color:#768da4; height:2px; border-radius:1px; }
  .md-library .md-item .md-led[data-link=up] { box-shadow:0 0 0 3px var(--md-tint); }
  .mt-devices .md-footer { gap:7px; justify-content:flex-end; }
  .md-library .md-item .md-footer.md-confirm { grid-column:1/-1; border-top:1px solid var(--md-edge); padding-top:10px; }
  .mt-devices .md-footer .md-btn { font-size:13px; padding:5px 11px; min-height:31px; }
  .mt-devices .md-footer .md-light { padding-inline:3px; }
  .mt-devices .md-footer [data-testid=mt-device-delete]:enabled:hover { color:#a33d3c; border-color:transparent; background:#fff2ef; }
  .mt-devices .md-footer strong { font-size:13px; color:var(--md-error); }
  .mt-devices .md-footer.md-confirm strong { flex:1 1 220px; }
  .mt-devices .md-empty { text-align:center; margin:clamp(22px,11cqw,130px) auto; max-width:650px; }
  .mt-devices .md-empty h3 { font-size:22px; margin-bottom:6px; }
  .mt-devices .md-gallery { display:flex; align-items:center; gap:4%; margin-bottom:32px; }
  .mt-devices .md-gallery .mt-device-image { width:30%; }
  .mt-devices .md-empty button { margin-top:22px; }
  .mt-devices .md-columns { display:grid; grid-template-columns:minmax(225px, .85fr) minmax(330px, 1.45fr); align-items:start; gap:16px; }
  .mt-devices .md-column { display:grid; gap:14px; min-width:0; }
  .mt-devices .md-column:not(.md-array-fields) { grid-template-columns:minmax(0,1fr); }
  .mt-devices .md-field { display:grid; min-width:0; gap:6px; font-weight:550; font-size:13px; color:#344e65; }
  .mt-devices .md-card input:not([type=checkbox]),.mt-devices .md-card select { display:block; min-width:0; min-height:36px; width:100%; font-size:13px; font-weight:400; font-family:inherit; padding:7px 10px; text-overflow:ellipsis; background:#fff; border:1px solid #d4dfe8; border-radius:7px; color:var(--pangea-ink,#1d3555); }
  .mt-devices .md-card :is(input:not([type=checkbox]),select):focus-visible { border-color:var(--pangea-blue,#0868ee); outline:2px solid var(--pangea-blue-soft,#e9f2ff); }
  .mt-devices .md-ports { max-height:314px; overflow:auto; padding:3px; margin:-3px; display:grid; gap:9px; }
  .mt-devices .md-port { display:grid; gap:10px; align-items:center; grid-template-columns:minmax(0,1fr) 8px 115px 32px; }
  .mt-devices .md-range { display:grid; align-items:end; grid-template-columns:minmax(70px,1fr) 75px 65px auto; gap:8px; padding:12px; border-radius:9px; background:#f0f5f9; }
  .mt-devices .md-stage { padding:6px 0; }
  .mt-devices .md-stage .mt-device-image { height:63px; }
  .mt-devices .md-slots { display:flex; flex-wrap:wrap; gap:6px; max-height:132px; overflow:auto; padding:3px; margin:-3px; }
  .mt-devices .md-slots .md-row { gap:0; border:1px solid #dbe4ec; border-radius:7px; max-width:100%; }
  .mt-devices .md-slots .md-row:has([aria-pressed=true]) { background:var(--pangea-blue-soft,#e9f2ff); border-color:var(--pangea-blue,#0868ee); }
  .mt-devices .md-slots .md-btn { min-height:30px; padding:4px 8px; background:transparent; border:0; gap:6px; font-size:12px; white-space:normal; overflow-wrap:anywhere; }
  .mt-devices .md-slots .md-btn[aria-pressed=true] { color:var(--pangea-link,#075fd4); font-weight:600; }
  .mt-devices .md-slots .md-btn+.md-btn { color:#08716b; border-left:1px solid #dbe4ec; border-radius:0 7px 7px 0; }
  .mt-devices .md-slot-config { display:flex; align-items:center; gap:8px; }
  .mt-devices .md-slot-config input { flex:1; }
  .mt-devices .md-slot-form { display:flex; align-items:end; flex-wrap:wrap; gap:8px; padding:12px; border-radius:9px; background:#f0f5f9; }
  .mt-devices .md-slot-form .md-field { flex:1 1 105px; }
  .mt-devices .md-slot-form .md-field:last-of-type:not(:only-of-type) { flex:0 1 74px; }
  .mt-devices .md-tools { display:flex; align-items:center; flex-wrap:wrap; gap:5px; }
  .mt-devices .md-tools .md-btn { padding-inline:8px; }
  .mt-devices .md-form-bottom { position:sticky; bottom:0; display:flex; flex-wrap:wrap; align-items:center; gap:12px; justify-content:flex-end; padding-block:14px; margin-top:12px; border-top:1px solid var(--pangea-line,#dce2ed); background:var(--pangea-canvas,#f2f4f9); z-index:2; }
  .mt-devices .md-form-bottom .md-alert { margin:0 auto 0 0; flex:1 1 220px; }
  .mt-devices .md-form-bottom .md-delete-left:not(:has(~ .md-alert)) { margin-right:auto; }
  .mt-devices .md-form-bottom .md-delete-prompt { margin:0 auto 0 0; flex:1 1 220px; font-size:13px; color:#a33126; }
  @container(max-width:900px) {
    .md-library .md-item { grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(100px,.7fr) 140px; padding:12px; gap:8px; }
    .md-library .md-hardware { grid-template-columns:56px minmax(0,1fr); gap:9px; }
    .mt-devices .md-footer .md-btn:not(.md-light) { padding-inline:7px; }
  }
  @container(max-width:720px) {
    .md-library .md-item { grid-template-columns:minmax(0,1.1fr) minmax(0,1fr); gap:10px; }
    .md-library .md-filters .md-search { flex-basis:100%; max-width:none; }
    .md-library .md-btn.md-retry:not(.md-primary):not(.md-light) { margin-left:0; }
  }
  @container(max-width:430px) {
    .md-library .md-hardware,.md-library .md-readout { grid-column:1/-1; }
    .md-library .md-item { grid-template-columns:minmax(0,1fr) 140px; }
    .md-library .md-readout { padding-left:65px; }
  }
  @container(max-width:670px) {
    .mt-devices .md-search { flex-basis:150px; }
    .mt-devices .md-page { padding:14px; }
    .mt-devices .md-heading { margin-bottom:14px; }
    .mt-devices .md-filters { margin-bottom:13px; }
    .mt-devices .md-form-bottom { padding:10px 0; }
    .mt-devices .md-heading .md-row { gap:7px; }
    .mt-devices .md-heading .md-btn { padding-inline:10px; }
    .mt-devices .md-columns { grid-template-columns:minmax(0,1fr); }
    .mt-devices .md-filters select { flex:0 1 98px; }
    .mt-devices .md-card { padding:14px; }
    .mt-devices .md-range { grid-template-columns:minmax(80px,1fr) 72px 72px; }
    .mt-devices .md-port { gap:6px; grid-template-columns:minmax(0,1fr) 8px 95px 28px; }
  }
  .mt-devices.md-library { --md-dim:#577191; --md-bg:#f2f6fc; --md-edge:#dce7f5; --md-ink:#1c3858; --md-surface:white }
  .mt-devices .md-grid, .mt-devices .md-card { border-radius:15px; box-shadow:0 4px 14px #23579108; border-color:#d7e5f5 }
  .mt-devices .md-filters :is(input,select) { border-radius:9px; border-color:#d0dff1; min-height:36px }
  .mt-devices .md-heading h3 { letter-spacing:-.015em; font-weight:620 }
  .mt-devices .md-heading .md-count { border-radius:8px; background:#edf5ff; color:#2c67ab }
  .mt-devices .md-item { padding-block:16px; border-radius:10px }
  .mt-devices .md-item:is(:hover,:focus-within) { background:#f2f8ff; box-shadow:inset 3px 0 #2984fb }
  .mt-devices .md-item .md-hardware { background:linear-gradient(140deg,#edf6ff,#f7fbff); border-radius:11px }
  .mt-devices .md-item h4 { color:#264d77; font-weight:620 }
  .mt-devices .md-item .md-readout { color:#365578; font-variant-numeric:tabular-nums }
  .mt-devices .md-port:focus-within { background:#edf6ff; border-radius:9px }
  .mt-devices :is(.md-card,.md-grid) button.md-btn { border-radius:8px }
  .mt-devices .md-btn.md-danger:not(:hover) { color:#b3373c; border-color:#f2cdd1 }
  @media (prefers-reduced-motion:no-preference) {
    :root:not([data-pangea-motion=quiet]) .mt-devices {
      & :is(.md-item,.mt-device-image,.md-port) { transition:background-color .19s,box-shadow .26s,transform .28s cubic-bezier(.17,.85,.23,1) }
      & .md-item:is(:hover,:focus-within) .mt-device-image { transform:scale(1.055) }
      & .md-card { animation:md-appear .24s cubic-bezier(.17,.85,.23,1) }
    }
    @keyframes md-appear { from { opacity:.6; translate:0 5px } }
  }
`

export function createManualDevices(React, request) {
  const h = React.createElement
  const DoradoEditor = createDoradoEditor(React)
  const HostHardware = createHostHardware(React)
  const DeviceConnection = request && createDeviceConnection(React, request)
  const SwitchPreview = createSwitchPreview(React, request)
  const PeerEditor = createPeerEditor(React)
  const ProfileImport = request && createProfileImport(React, request)
  const button = (label, onClick, cls = '', attrs = {}) =>
    h('button', { type: 'button', className: 'md-btn ' + cls, onClick, ...attrs }, label)
  const iconLabel = (icon, text) => h(React.Fragment, null, deskIcon(h, icon, 15), text)
  const field = (label, child) => h('label', { className: 'md-field' }, label, child)
  const options = map => Object.entries(map).map(([value, label]) => h('option', { key: value, value }, label))
  const status = link => h('span', { className: 'md-led', 'data-link': link, 'aria-hidden': true })
  const title = device => device.kind === 'host' ? hostTitle(device) : device.model

  return function ManualDevices({ devices = [], networks = [], onSave, onDelete, busy, initialKind, onBuild, onDirtyChange, addRequest,
    editRequest, active = true, deviceLocate, locks = {}, migration, onMigrate, onReload, onRefresh, wiringDraft, compared, renderLocate,
    addToNetwork, onSaveAndInclude, onOpenNetwork, operationProgress, wireStatuses }) {
    const [draft, setDraft] = React.useState(() => initialKind ? newDevice(initialKind) : null)
    const [importing, setImporting] = React.useState(null)
    const [targetProfile, setTargetProfile] = React.useState('')
    const [targetDevices, setTargetDevices] = React.useState([])
    const [initialProfileId, setInitialProfileId] = React.useState('')
    const [query, setQuery] = React.useState('')
    const [kindFilter, setKindFilter] = React.useState('')
    const [stateFilter, setStateFilter] = React.useState('')
    const [fromNetwork, setFromNetwork] = React.useState(false)
    const [confirm, setConfirm] = React.useState(null)
    const [customCard, setCustomCard] = React.useState(null)
    const [range, setRange] = React.useState(null)
    const [selectedSlot, selectSlot] = React.useState(null)
    const [slotForm, setSlotForm] = React.useState(null)
    const [error, setError] = React.useState('')
    const [pending, setPending] = React.useState(false)
    const [connection, setConnection] = React.useState(null)
    const [preview, setPreview] = React.useState(null)
    const [collecting, setCollecting] = React.useState(false)
    const scanTask = React.useRef(null)
    const saving = React.useRef(false)
    const page = React.useRef(null)
    const ports = React.useRef(null)
    const revealEnd = React.useRef(false)
    const sent = React.useRef(null)
    const handledEdit = React.useRef(null)
    const handledLocate = React.useRef(null)
    const locked = pending || busy || collecting || !!connection?.testing
    const existing = draft && devices.find(d => d.id === draft.id)
    const automatic = connection?.mode === 'collect'
    const scan = draft?.[discoveryField[draft?.kind]]
    const sources = connection?.profiles || []
    const selectedAddress = sources.find(p => p.ip === draft?.address)?.ip || sources[0]?.ip
    const invalid = automatic && (connection.error || !sources.length)
    const needsScan = automatic && scan && (!sameSources(scan, sources) ||
      ((connection.connectionDrafts.length || preview?.usedDrafts) && preview?.revision !== connection.revision))
    // Drop only the untouched template on the first SSH inventory. Previously
    // saved IDs, hand-edited ports and manual corrections must survive.
    const discardDefaults = automatic && !existing && !scan && draft.kind !== 'array' && !draft.slots.length &&
      draft.ports.length === 4 && draft.ports.every((p, i) => p.name === (draft.kind === 'host' ? 'eth' + i : '0' + (i + 1)) &&
        p.link === 'unknown' && !p.hostPlacement && !p.peerMac && !p.peerPortId)
    const profile = doradoProfile(draft)
    const choosing = draft?.kind === 'array' && !draft.ports.length && !draft.slots.length && !draft.model
    const slots = draft?.slots || []
    const slot = selectedSlot === null ? slots[0] : slots.find(s => s.name === selectedSlot)
    const grouped = new Set(slot ? slot.portIds : slots.flatMap(s => s.portIds))
    const bank = draft?.ports.filter(p => grouped.has(p.id) === !!slot) || []
    const occupied = slots.filter(s => s.observed || s.portIds.length).length
    const hardware = draft && hasHostPanel(draft)
    const editing = !!draft
    const uses = device => networks.filter(network => network.deviceIds.includes(device.id))
    const reserved = new Set()
    const references = existing ? uses(existing) : []
    if (existing && wiringDraft?.deviceIds.includes(existing.id)) {
      const current = references.find(n => n.id === wiringDraft.id)
      if (!current || JSON.stringify(current.links) !== JSON.stringify(wiringDraft.links)) {
        references.push({ ...wiringDraft, name: (wiringDraft.name || '新组网') + ' · 草稿' })
      }
    }
    for (const network of references) {
      for (const { a, b } of network.links) {
        if (a.deviceId === existing.id) reserved.add(a.portId)
        if (b.deviceId === existing.id) reserved.add(b.portId)
      }
    }

    function open(value, profileId = '', include = false) {
      setFromNetwork(include)
      setImporting(false)
      setTargetProfile('')
      setTargetDevices([])
      setInitialProfileId(profileId)
      setConnection(null)
      setPreview(null)
      setCustomCard(null)
      setDraft(value ? { ...value, slots: deviceSlots(value) } : null)
      selectSlot(null)
      setSlotForm(null)
      setConfirm(null)
      setRange(null)
      setError('')
      if (page.current) page.current.scrollTop = 0
    }

    function importDevice(profile) {
      // Reopening a secondary controller should retain its entire saved
      // collection set, including the primary management connection.
      const matches = p => p?.id === profile.id && p.ip === profile.ip
      const bound = devices.filter(d => d.kind === profile.kind &&
        (d.connectionIds?.includes(profile.id) || matches(d.hostDiscovery?.profile) || d.discovery?.profiles.some(matches)))
      if (bound.length > 1) return setError('该连接已关联多台设备，请在设备库中逐台核对。')
      if (bound.length) return open(bound[0])
      const next = newDevice(profile.kind)
      const base = profile.name?.trim().slice(0, 84) || profile.ip.slice(0, 84)
      const names = new Set(devices.map(d => keyOf(d.name)))
      let name = base
      for (let i = 1; names.has(keyOf(name)); i++) name = base + ' · ' + kinds[profile.kind] + (i === 1 ? '' : ' ' + i)
      if (profile.kind === 'host') next.ports = []
      open({ ...next, address: profile.ip, name }, profile.id)
    }

    React.useEffect(() => {
      if (addRequest && sent.current !== addRequest) {
        sent.current = addRequest
        if (!editing && !locked) open(newDevice(initialKind || 'host'), '', true)
      }
    }, [addRequest, editing, locked, initialKind])
    React.useEffect(() => {
      if (editRequest?.token && handledEdit.current !== editRequest.token && !locked) {
        handledEdit.current = editRequest.token
        const target = devices.find(d => d.id === editRequest.id)
        if (target) open(target)
      }
    }, [editRequest, devices, locked])
    React.useEffect(() => {
      if (!active || locked || !deviceLocate || handledLocate.current === deviceLocate.request) return
      handledLocate.current = deviceLocate.request
      if (editing) return setError('请先保存或取消正在编辑的设备，再打开任务关联设备。')
      const { id, device_selection: selection } = deviceLocate
      const roles = ['host', 'array'].filter(role => selection?.[role]?.device_id)
      setTargetProfile('')
      setTargetDevices([])
      setImporting(false)
      setError('')
      clearFilters()
      if (roles.length > 1) {
        setTargetDevices(roles.map(kind => ({ kind, ...selection[kind] })))
        return
      }
      const selected = selection?.[roles[0]]
      if (selected || id?.startsWith('device:')) {
        const target = devices.find(d => d.id === (selected?.device_id || id.slice(7)) && (!selected || d.kind === roles[0]))
        if (target) open(target)
        else setError('未找到任务引用的设备，请核对原始记录。')
        return
      }
      if (!id) return open(newDevice('host'))
      const rows = migration?.entries?.filter(p => p.id === id) || []
      if (rows.length === 1 && rows[0].status === 'bound') return importDevice(rows[0])
      setTargetProfile(id)
      setImporting(true)
    }, [deviceLocate, active, locked, editing, devices, migration])
    React.useEffect(() => { onDirtyChange?.(editing) }, [editing, onDirtyChange])
    React.useEffect(() => () => scanTask.current?.abort(), [])
    React.useLayoutEffect(() => {
      if (revealEnd.current && ports.current) ports.current.scrollTop = ports.current.scrollHeight
      revealEnd.current = false
    }, [draft?.ports.length])

    function clearFilters() {
      setQuery('')
      setKindFilter('')
      setStateFilter('')
    }

    const connectionChanged = React.useCallback(value => {
      setConnection(value)
      setError('')
      if (value.mode === 'manual') {
        setPreview(null)
        setDraft(d => d?.[discoveryField[d.kind]] || d?.connectionIds?.length ? manualInventory(d) : d)
      }
    }, [])

    async function collect() {
      if (scanTask.current || locked || !automatic || invalid || (draft.kind === 'array' && !profile)) return
      const task = new AbortController()
      scanTask.current = task
      setCollecting(true)
      setError('')
      // Pending secrets travel only to the collection endpoint and the final
      // save. Keep them out of inventories, snapshots and progress payloads.
      const { connectionDrafts, revision } = connection
      const previewRequest = (url, options) => request(url, !connectionDrafts.length ? options : {
        ...options, body: JSON.stringify({ ...JSON.parse(options.body), connectionDrafts }),
      })
      const profiles = sources.map(({ id, ip }) => ({ id, ip }))
      const device = { ...draft, address: selectedAddress, ports: discardDefaults ? [] : draft.ports }
      try {
        const result = draft.kind === 'array' ? await scanDorado(previewRequest, device, profiles, task.signal)
          : draft.kind === 'host' ? await scanHost(previewRequest, device, profiles[0], task.signal)
            : await scanSwitch(previewRequest, device, profiles[0], task.signal)
        if (task.signal.aborted) return
        setDraft({ ...result.device, name: draft.name.trim() || sources[0].name?.slice(0, 96) || profiles[0].ip })
        setPreview({ revision, usedDrafts: !!connectionDrafts.length, warnings: result.warnings })
        setRange(null)
        selectSlot(null)
      } catch (e) {
        if (task.signal.aborted) return
        if (scan && sameSources(scan, profiles)) {
          setDraft({ ...draft, [discoveryField[draft.kind]]: { ...scan, failedAt: new Date().toISOString() } })
        }
        setError(e.message + (scan ? ' 已保留上次采集记录。' : ''))
      } finally {
        scanTask.current = null
        setCollecting(false)
      }
    }

    function collectionPanel() {
      const needsModel = draft.kind === 'array' && !profile
      const updated = preview?.revision === connection.revision && !scan?.failedAt
      const warnings = updated && preview?.warnings
      const review = draft.kind === 'array' && scan && arrayInventory(draft).issues
      return h('section', { className: 'md-card md-scan', 'aria-label': '采集预览' },
        h('div', { className: 'md-row md-between' }, h('h4', null, '采集预览'),
          scan && h('time', { className: 'md-muted', dateTime: scan.collectedAt },
            (review ? '上次采集 · ' : '上次成功 · ') + new Date(scan.collectedAt).toLocaleString('zh-CN'))),
        h('div', { className: 'md-row' },
          collecting ? button('取消采集', () => scanTask.current?.abort(), 'md-light') :
            button((scan ? '重新' : '') + scanLabels[draft.kind], collect, 'md-primary', {
              disabled: locked || !!invalid || needsModel || !!customCard || !!slotForm, 'data-testid': 'device-collect',
            }),
          h('span', { className: 'md-muted', role: 'status' }, collecting && waitMark(h), collecting ? '正在读取设备信息…' :
            needsModel ? '请先选择支持采集的阵列机型，也可以先保存管理连接。' :
            !scan ? '尚未采集，可以先保存管理连接。' :
            updated && review ? '采集结果需核对，请查看下方明细。' :
            updated ? '采集成功，保存设备后同步到组网。' : '采集只读取设备信息。')),
        needsScan && h('div', { className: 'md-scan-warn' }, '连接已变更，下方为原采集记录。请重新采集后保存，或切换到手动建档。'),
        scan && draft.kind === 'array' && profile && doradoPreview(h, draft, profile, locked, change, setError),
        scan && draft.kind === 'host' && h('div', { className: scan.failedAt ? 'md-scan-warn' : 'md-scan-result' },
          scan.failedAt ? '采集失败 · 端口状态未知' : hostScanSummary(draft)),
        !!warnings?.length && draft.kind !== 'switch' && h('div', { className: 'md-scan-warn' }, warnings.join(' ')))
    }

    async function persist(next, includeId, drafts = []) {
      if (locked || saving.current) return
      saving.current = true
      setPending(true)
      setError('')
      try {
        if (includeId) await onSaveAndInclude(next, includeId, drafts)
        else await onSave(next, drafts)
        if (draft) clearFilters()
        open(null)
      } catch (e) {
        setError(e.message || '设备保存失败，请重试')
      } finally {
        saving.current = false
        setPending(false)
      }
    }

    async function removeDevice(device) {
      if (locked || saving.current) return
      if (!onDelete) return persist(devices.filter(d => d.id !== device.id))
      saving.current = true
      setPending(true)
      setError('')
      try {
        await onDelete(device.id)
        if (draft?.id === device.id) clearFilters()
        open(null)
      } catch (e) {
        setError(e.message || '设备删除失败，请重试')
      } finally {
        saving.current = false
        setPending(false)
      }
    }

    function submit(e, include = false) {
      e.preventDefault()
      if (locked) return
      if (invalid) return setError(connection.error || '请填写或选择管理连接')
      if (needsScan) return setError('管理连接已变更，请重新采集或切换到手动建档')
      if (customCard) return setError('请先应用或取消自定义卡件')
      if (slotForm) return applySlot()
      const device = { ...draft, name: draft.name.trim(), model: draft.model.trim(),
        ...(connection && { connectionIds: automatic ? connection.connectionIds : [] }),
        address: automatic ? selectedAddress : draft.address.trim(),
        ports: discardDefaults ? [] : draft.ports.map(port => ({ ...port, name: port.name.trim() })) }
      const problem = validate(device, devices)
      if (problem) return setError(problem)
      const next = existing ? devices.map(d => d.id === device.id ? device : d) : [...devices, device]
      return persist(next, include ? device.id : null, automatic ? connection.connectionDrafts : [])
    }

    function membership(device, refs) {
      const inDraft = wiringDraft?.deviceIds.includes(device.id)
      const build = onBuild && !inDraft && button(iconLabel('link', '加入组网'), () => onBuild(device.id), 'md-use', {
        disabled: locked || !device.ports.length, 'data-testid': 'mt-device-use',
        title: !device.ports.length ? '请先在设备中插入卡件' : '加入「' + (wiringDraft?.name || '新组网') + '」草稿',
      })
      if (!refs.length) return inDraft ? h('span', { className: 'md-muted' }, '组网草稿中') :
        build || h('span', { className: 'md-muted' }, '未组网')
      if (!onOpenNetwork) return h('span', { className: 'md-muted', title: refs.map(n => n.name).join('、') }, refs.length + ' 套组网')
      if (refs.length === 1 && !build) return button(iconLabel('topology', refs[0].name), () => onOpenNetwork(refs[0].id, device.id),
        'md-light md-open', { disabled: locked, title: '定位到「' + refs[0].name + '」中的' + device.name })
      return h('select', { value: '', disabled: locked, 'aria-label': '定位 ' + device.name + ' 所在组网',
        onChange: e => {
          const value = e.target.value
          if (value === '+') onBuild(device.id)
          else if (value) onOpenNetwork(value, device.id)
        } },
        h('option', { value: '', disabled: true }, refs.length + ' 套组网'),
        refs.map(n => h('option', { key: n.id, value: n.id }, n.name)),
        build && h('option', { value: '+', disabled: !device.ports.length }, '加入「' + (wiringDraft?.name || '新组网') + '」草稿'))
    }

    function card({ device, refs, scan, counts, array, cards, slots, issues, flags }) {
      const { up, down, empty, unreported, stale, unknown } = counts
      const total = up + down + empty + unreported + stale + unknown
      const downLabel = array && !down ? array.noDown : down
      const summary = [total + ' 个端口', 'UP ' + up, 'DOWN ' + downLabel,
        empty && '空口 ' + empty, unreported && '未采集 ' + unreported,
        stale && '本次未采到 ' + stale, '未知 ' + unknown].filter(Boolean).join(' · ')
      const changes = compared?.get(device.id)
      const inDraft = Boolean(wiringDraft?.deviceIds.includes(device.id))
      const inUse = refs.length > 0 || inDraft
      const ids = device.connectionIds || scan?.profiles?.map(p => p.id) || [scan?.profile?.id].filter(Boolean)
      const holder = locks['device:' + device.id] || (device.address && locks[device.address]) ||
        Object.values(locks).find(row => ids.includes(row.environment_id) || row.profile_ids?.some(id => ids.includes(id)))
      const readOnly = locked || !!holder
      const deleteLocked = readOnly || (inUse && !onDelete)
      const model = title(device)
      const refreshLabel = device.hostDiscovery ? '主机信息' : device.switchDiscovery ? '交换机端口' : '卡件和端口'
      const time = scan && new Date(scan.collectedAt)
      const detail = flags.failed ? '上次尝试 · ' + new Date(scan.failedAt).toLocaleString('zh-CN') :
        device.hostDiscovery ? hostScanSummary(device) : device.discovery ? scanSummary(device, array) :
          device.switchDiscovery ? device.ports.filter(p => p.switchObserved?.collectedAt === scan.collectedAt &&
            p.switchObserved.neighbors.length).length + ' 个口有邻居' : ''
      return h('article', { key: device.id, className: 'md-item', 'data-kind': device.kind,
        'data-device-id': device.id, 'aria-label': device.name },
        h('div', { className: 'md-hardware' }, manualDeviceImage(h, device),
          h('div', { className: 'md-identity' },
            h('h4', null, device.name),
            h('span', { className: 'md-muted' }, [kinds[device.kind], model !== device.name && model].filter(Boolean).join(' · ')),
            device.address && h('span', { className: 'md-address', title: '管理地址' }, device.address))),
        h('div', { className: 'md-readout', title: detail || undefined },
          h('div', { className: 'md-status' }, status(up ? 'up' : down ? 'down' : 'unknown'),
            (device.simulated ? '模拟 · ' : '') + summary),
          holder && h('div', { className: 'md-status', 'data-tone': 'warning' }, waitMark(h, 'waiting'), '占用中 · ', holder.activity || holder.verify_id || '真机核验'),
          array && h('div', { className: 'md-status', 'data-tone': flags.unplaced ? 'warning' : undefined }, array.summary),
          !!issues.length && h('div', { className: 'md-status', 'data-tone': flags.failed || flags.down ? 'error' : 'warning' }, issues.join(' · ')),
          scan && Number.isFinite(time.getTime()) ? h('time', { className: 'md-muted', dateTime: scan.collectedAt,
            title: '上次成功采集 · ' + time.toLocaleString('zh-CN') }, (flags.failed ? '上次成功' : '采集') + ' · ' + scanDate.format(time)) :
            !scan && h('div', { className: 'md-muted' }, device.connectionIds?.length ? '已绑定管理连接 · 尚未采集' : '手动标记 · 未采集',
              slots > 0 && ' · ' + cards + ' 张卡 · ' + (slots - cards) + ' 个空槽'),
          array && !flags.failed && arrayControllerRows(h, array, true),
          changes?.length > 0 && h('details', { className: 'md-changes' },
            h('summary', null, '最近采集变化（' + changes.length + '）'),
            h('ul', null, changes.map((row, i) => h('li', { key: i },
              h('strong', null, row.name + ' · ' + row.field), row.before + ' → ' + row.after))))),
        h('div', { className: 'md-belongs' }, membership(device, refs)),
        confirm === device.id
          ? h('div', { className: 'md-row md-footer md-confirm' },
            h('strong', null, deviceRemovalMessage(device, planDeviceRemoval(device.id, devices, networks), inDraft)),
            button('取消', () => setConfirm(null), 'md-light', { disabled: locked }),
            button('确认删除', () => removeDevice(device), 'md-danger',
              { disabled: deleteLocked, 'data-testid': 'mt-device-confirm' }))
          : h('div', { className: 'md-row md-footer' },
            scan && onRefresh && button(h(React.Fragment, null, deskIcon(h, 'refresh', 15), h('span', { className: 'md-visually-hidden' }, '刷新' + refreshLabel)),
              () => onRefresh([device]), 'md-light', { disabled: readOnly, title: '刷新' + refreshLabel, 'aria-label': '刷新 ' + device.name + ' ' + refreshLabel }),
            button('编辑', () => open(device), '', { disabled: readOnly, 'data-testid': 'mt-device-edit' }),
            button('删除', () => { setConfirm(device.id); setError('') }, 'md-light', {
              disabled: deleteLocked, title: inUse && !onDelete ? '请先从组网中移除设备' : '删除设备', 'data-testid': 'mt-device-delete' })))
    }

    function change(patch) { setDraft({ ...draft, ...patch }); setError('') }
    function changeKind(kind) {
      const reset = newDevice(kind)
      // Type changes must not silently replace ports entered by the user.
      const { prefix, start } = templates[draft.kind]
      const defaultSlots = draft.kind === 'array' ? slots.length === 1 && slots[0].name === 'A.IOM0' &&
        !slots[0].type && slots[0].portIds.length === 4 : !slots.length
      const pristine = choosing || (profile && !occupied && draft.ports.every(p => profile.onboardPorts.includes(p.name))) ||
        defaultSlots && draft.ports.length === 4 && draft.ports.every((port, i) =>
        port.link === 'unknown' && port.name === prefix + String(Number(start) + i).padStart(start.length, '0'))
      if (profile && occupied) return setError('切换设备类型前，请先拔出卡件。')
      setCustomCard(null)
      setInitialProfileId('')
      setConnection(null)
      setPreview(null)
      change({ kind, model: reset.model, connectionIds: undefined, discovery: undefined, hostDiscovery: undefined, switchDiscovery: undefined,
        ...(pristine ? { ports: reset.ports, slots: reset.slots } : draft.hostDiscovery ? { ports: manualHostPorts(draft.ports).map(({ hostPlacement, ...p }) => p) } : { ports: manualSwitchPorts(draft.ports).map(({ hostPlacement, ...p }) => p) }) })
      if (pristine) selectSlot(null)
      setSlotForm(null)
      setRange(null)
    }

    function changeModel(value) {
      try {
        let next
        if (value === 'manual') {
          if (draft.discovery && slots.some(s => s.observed && (!s.portIds.length || s.type.length > 64))) {
            return setError('存在无端口或型号过长的采集卡件，请先处理这些槽位再转为自定义阵列。')
          }
          if (choosing || !draft.ports.length) {
            const manual = newDevice('array', true)
            next = { model: manual.model, slots: manual.slots, ports: manual.ports }
          } else {
            next = { model: 'OceanStor', slots, ports: draft.ports }
          }
        } else {
          next = fitDorado(draft, value, id)
        }
        if (draft.discovery && value === 'manual') {
          next.discovery = undefined
          next.slots = next.slots.map(({ observed, ...slot }) => slot)
          next.ports = next.ports.map(({ observed, ...port }) => observed ? { ...port, link: 'unknown' } : port)
        }
        if (reserved.size && [...reserved].some(pid => !next.ports.some(p => p.id === pid))) {
          return setError('目标机型缺少已接线的板载口，请先解除相关接线。')
        }
        change(next)
        setCustomCard(null)
        chooseSlot(null)
      } catch (e) { setError(e.message) }
    }

    function modelPicker(input) {
      if (draft.kind === 'host') {
        const selected = Object.hasOwn(hostModelOptions, draft.model) ? draft.model : 'auto'
        return h('details', { className: 'hh-correction' },
          h('summary', null, selected !== 'auto' ? '修正识别结果 · 已手动指定机型' :
            draft.hostDiscovery ? '修正识别结果' : '自动识别机型 · 可手动指定'),
          field('设备型号', h('select', { value: selected, 'aria-label': '设备型号', disabled: locked,
            onChange: e => change({ model: e.target.value }) }, options(hostModelOptions))))
      }
      if (draft.kind === 'switch') return field('设备型号', input('设备型号', 'model', 128, '交换机型号（可选）'))
      return h(React.Fragment, null,
        field('阵列机型', h('select', { value: choosing ? '' : profile?.id ?? 'manual', 'aria-label': '阵列机型',
          disabled: locked || !!customCard || !!slotForm, onChange: e => changeModel(e.target.value) },
          choosing && h('option', { value: '', disabled: true }, '请选择阵列机型'),
          doradoModels.map(item => h('option', { key: item.id, value: item.id }, item.label)),
          h('option', { value: 'manual' }, '其他阵列（自定义）'))),
        !profile && !choosing && field('设备型号', input('设备型号', 'model', 128, '阵列型号')))
    }

    function append(next) {
      revealEnd.current = true
      change({ ports: [...draft.ports, ...next], slots: slots.map(s => s === slot
        ? { ...s, portIds: [...s.portIds, ...next.map(p => p.id)] } : s) })
      setRange(null)
    }
    function addOne() {
      const { prefix, start } = nextRange(draft, bank, slot)
      append(series(prefix, start, 1))
    }
    function addRange() {
      if (!/^\d{1,6}$/.test(range.start) || !/^\d{1,3}$/.test(range.count) || +range.count < 1 || +range.count > 256) {
        return setError('起始编号应为 1 到 6 位数字，每次可添加 1 到 256 个端口')
      }
      const next = series(range.prefix.trim(), range.start, Number(range.count))
      const names = new Set(draft.ports.map(port => keyOf(port.name)))
      const conflict = next.find(p => names.has(keyOf(p.name)))
      if (conflict) return setError('端口 ' + conflict.name + ' 已存在，请调整起始编号')
      append(next)
    }
    function chooseSlot(name) {
      selectSlot(name)
      setRange(null)
      setSlotForm(null)
      setError('')
      if (ports.current) ports.current.scrollTop = 0
    }
    function beginSlot(empty, target) {
      chooseSlot(target?.name ?? selectedSlot)
      setSlotForm({ name: target?.name || nextSlotName(draft), type: '', count: '4', empty, target })
    }
    function applySlot() {
      const { empty, target, count } = slotForm
      const name = slotForm.name.trim()
      if (!name) return setError('请填写槽位名称')
      if (slots.some(s => s !== target && keyOf(s.name) === keyOf(name))) return setError('同一设备不能重复添加槽位 ' + name)
      if (!empty && (!/^\d{1,3}$/.test(count) || +count < 1 || +count > 256)) return setError('请填写 1 到 256 之间的端口数')
      const next = empty ? [] : series(name + '.P', '0', Number(count))
      const names = new Set(draft.ports.map(p => keyOf(p.name)))
      const conflict = next.find(p => names.has(keyOf(p.name)))
      if (conflict) return setError('端口 ' + conflict.name + ' 已存在，请检查槽位或其他端口的名称')
      const item = { name, type: empty ? '' : slotForm.type.trim(), portIds: next.map(p => p.id) }
      change({ ports: [...draft.ports, ...next], slots: target ? slots.map(s => s === target ? item : s) : [...slots, item] })
      chooseSlot(name)
    }
    function removePorts(ids) {
      const remove = new Set(ids)
      if (ids.some(pid => reserved.has(pid))) return setError('请先解除端口接线')
      const ports = draft.ports.filter(p => !remove.has(p.id))
      change({ ports, slots: slots.map(s => {
        if (s !== slot) return s
        const portIds = s.portIds.filter(pid => !remove.has(pid))
        return { ...s, portIds, type: portIds.length ? s.type : '' }
      }) })
      setRange(null)
    }
    function slotEditor() {
      const input = (label, key, maxLength, attrs) => field(label, h('input', { value: slotForm[key], maxLength,
        'aria-label': label, disabled: locked, onChange: e => { setSlotForm({ ...slotForm, [key]: e.target.value }); setError('') }, ...attrs }))
      return h('div', { className: 'md-slot-form' },
        input('槽位名称', 'name', 48, { readOnly: !!slotForm.target, autoFocus: !slotForm.target }),
        !slotForm.empty && input('卡件型号', 'type', 64, { placeholder: '可选', autoFocus: !!slotForm.target }),
        !slotForm.empty && input('卡件端口数', 'count', 3, { inputMode: 'numeric' }),
        button(slotForm.empty ? '创建空槽' : '插入卡件', applySlot, 'md-use', { 'data-testid': 'mt-slot-apply', disabled: locked }),
        button('取消添加', () => chooseSlot(selectedSlot), 'md-light', { disabled: locked }))
    }
    function slotPicker() {
      const free = draft.ports.length - slots.reduce((n, s) => n + s.portIds.length, 0)
      return h('div', { className: 'md-slots', role: 'group', 'aria-label': '槽位' },
        slots.map(s => h('div', { key: s.name, className: 'md-row', 'data-slot': s.name },
          button(s.name + (s.portIds.length ? ' · ' + s.portIds.length + ' 口' : ' · 空槽'), () => chooseSlot(s.name), '',
            { disabled: locked, 'aria-pressed': slot === s, title: s.type || undefined, 'data-testid': 'mt-slot-select' }),
          !s.portIds.length && button('插卡', () => beginSlot(false, s), '', { disabled: locked, 'data-testid': 'mt-slot-fill' }))),
        h('div', { className: 'md-row' }, button('独立端口 · ' + free, () => chooseSlot(''), '',
          { disabled: locked, 'aria-pressed': !slot })))
    }
    function slotConfig() {
      const used = slot.portIds.some(pid => reserved.has(pid))
      const remove = () => {
        if (slot.portIds.length) return removePorts(slot.portIds)
        change({ slots: slots.filter(s => s !== slot) })
        chooseSlot(null)
      }
      return h('div', { className: 'md-slot-config' },
        slot.portIds.length
          ? h('input', { value: slot.type || '', maxLength: 64, 'aria-label': '已选卡件型号', placeholder: '卡件型号（可选）',
            disabled: locked, onChange: e => change({ slots: slots.map(s => s === slot ? { ...s, type: e.target.value } : s) }) })
          : h('span', { className: 'md-muted' }, '此槽位未插卡'),
        button(slot.portIds.length ? '拔出卡件' : '删除空槽', remove, 'md-light', { 'data-testid': 'mt-slot-remove',
          disabled: locked || used, title: used ? '卡件已接线，无法拔出' : undefined }))
    }
    function portRow(port, i) {
      const label = '端口 ' + (i + 1)
      const rename = patch => change({ ports: draft.ports.map(p => p.id === port.id ? { ...p, ...patch } : p) })
      const used = reserved.has(port.id)
      const observed = port.hostObserved
      const fresh = observed && !draft.hostDiscovery?.failedAt && observed.collectedAt === draft.hostDiscovery?.collectedAt
      const link = displayPortLink(draft, port)
      return h('div', { key: port.id, className: 'md-port' },
        h('input', { value: observed?.name || port.name, 'aria-label': label + ' 名称', maxLength: 96, disabled: locked || used || !!observed,
          title: used ? '已接线，改名或移除前请先解除接线' : undefined, onChange: e => rename({ name: e.target.value }) }),
        status(link),
        h('select', { value: link, 'aria-label': label + ' Link', disabled: locked || !!observed,
          onChange: e => rename({ link: e.target.value }) }, options(linkLabels)),
        button('−', () => removePorts([port.id]), 'md-light', {
          'aria-label': '移除' + label, title: used ? '已接线，无法移除' : '移除端口', disabled: locked || used || draft.ports.length === 1 }),
        observed && h('span', { className: 'md-muted md-host-info' },
          fresh ? hostInterfaceText(observed) || '本次采集' : '本次未采到 · 已保留接线位置'))
    }

    function logicalInterfaces(rows) {
      if (!rows?.length) return null
      return h('details', { className: 'md-logical' },
        h('summary', null, '逻辑接口（' + rows.length + '）'),
        rows.map(row => h('div', { className: 'md-row', key: row.name },
          status(draft.hostDiscovery?.failedAt ? 'unknown' : row.link), h('strong', null, row.name),
          h('span', { className: 'md-muted' }, [row.kind, hostInterfaceText(row)].filter(Boolean).join(' · ')))))
    }

    function portPanel(manualOnly = false) {
      const order = new Map(draft.ports.map((p, i) => [p.id, i]))
      const canAdd = !slot || slot.portIds.length > 0
      const rangeField = (label, key, maxLength) => field(label, h('input', { value: range[key], 'aria-label': label, maxLength, disabled: locked,
        inputMode: key === 'prefix' ? 'text' : 'numeric', onChange: e => { setRange({ ...range, [key]: e.target.value }); setError('') } }))
      return h('div', { className: 'md-card md-column' },
        h('div', { className: 'md-row md-between' }, h('h4', null, '卡件与端口'),
          h('span', { className: 'md-muted' }, (slots.length ? occupied + ' 张卡 · ' + (slots.length - occupied) + ' 个空槽 · ' : '') +
            draft.ports.length + (draft.hostDiscovery ? ' 个端口' : ' 个端口 · 手动 Link'))),
        !manualOnly && logicalInterfaces(draft.hostDiscovery?.logical),
        slots.length > 0 && slotPicker(),
        slotForm ? slotEditor() : slot && slotConfig(),
        !slotForm && bank.length > 0 && h('div', { className: 'md-ports', ref: ports }, bank.map(p => portRow(p, order.get(p.id)))),
        !slotForm && bank.some(p => !p.hostObserved && reserved.has(p.id)) && h('div', { className: 'md-muted' }, '已接线的端口仅可更新 Link 状态'),
        !slotForm && h('div', { className: 'md-tools' },
          button(iconLabel('add', '添加卡件'), () => beginSlot(false), 'md-use', { disabled: locked, 'data-testid': 'mt-slot-add' }),
          button('添加空槽', () => beginSlot(true), '', { disabled: locked, 'data-testid': 'mt-slot-empty' }),
          canAdd && button('添加端口', addOne, 'md-light', { disabled: locked }),
          canAdd && button(range ? '取消批量添加' : '批量添加', () => { setRange(range ? null : nextRange(draft, bank, slot)); setError('') },
            'md-light', { disabled: locked })),
        range && h('div', { className: 'md-range' }, rangeField('端口前缀', 'prefix', 86),
          rangeField('起始编号', 'start', 6), rangeField('数量', 'count', 3), button('添加', addRange, '', { disabled: locked })))
    }

    function form() {
      const joining = fromNetwork && addToNetwork && onSaveAndInclude
      const hasPorts = !discardDefaults && draft.ports.length > 0
      const cannotSave = locked || !!invalid || !!needsScan || !!slotForm || !!customCard || (choosing && !automatic)
      const existingInDraft = Boolean(existing && wiringDraft?.deviceIds.includes(existing.id))
      const existingInUse = Boolean(existing && (uses(existing).length > 0 || existingInDraft))
      const existingDeleteLocked = locked || (existingInUse && !onDelete)
      const input = (label, key, maxLength, placeholder) =>
        h('input', { value: draft[key], 'aria-label': label, disabled: locked, maxLength, placeholder, autoFocus: key === 'name',
          onChange: e => change({ [key]: e.target.value }) })
      return h('form', { onSubmit: submit },
        h('div', { className: 'md-heading md-row md-between' },
          h('h3', null, existing ? '编辑设备' : '添加设备')),
        h('div', { className: profile || choosing || DeviceConnection ? 'md-array-form' : hardware ? 'md-columns md-host-form' : 'md-columns' },
          h('div', { className: 'md-card md-column' + (profile || choosing || DeviceConnection ? ' md-array-fields' : ' md-basic') },
            !DeviceConnection && hardware && h('div', { className: 'md-basic-title' }, deskIcon(h, 'host'), '设备信息'),
            !DeviceConnection && !profile && !choosing && !hardware && h('div', { className: 'md-stage' }, manualDeviceImage(h, draft)),
            field('设备类型', h('select', { value: draft.kind, disabled: !!existing || locked || !!customCard, 'aria-label': '设备类型',
              onChange: e => changeKind(e.target.value) }, options(kinds))),
            field('设备名称', input('设备名称', 'name', 96, kinds[draft.kind] + '名称')),
            modelPicker(input),
            !automatic && field('管理地址（可选）', input('管理地址', 'address', 255, 'IP 或主机名'))),
          DeviceConnection && h(DeviceConnection, { key: draft.kind + ':' + draft.id, device: draft,
            value: connection, initialProfileId, isNew: !existing, active, disabled: locked || !!slotForm || !!customCard,
            onChange: connectionChanged }),
          automatic && collectionPanel(),
          draft.switchDiscovery ? h(SwitchPreview, {
            key: [draft.id, scan.collectedAt, connection?.revision, scan.failedAt].join('/'), device: draft,
            connectionDrafts: connection?.connectionDrafts, online: automatic && !invalid && !needsScan && !draft.simulated, locked,
          }) :
          discardDefaults ? null : hardware ? h('div', { className: 'md-column' },
            h(HostHardware, { key: draft.id, device: draft, change, locked, renderLocate: connection?.dirty || needsScan ? undefined : renderLocate, frontImage: manualDeviceImage(h, draft) }),
            logicalInterfaces(draft.hostDiscovery?.logical),
            h('details', { className: 'hh-more' },
              h('summary', null, '端口清单与手动添加'), portPanel(true))) :
          choosing ? h('div', { className: 'md-card md-empty' },
            manualDeviceImage(h, draft), h('h4', null, '选择机型后显示实际槽位'),
            h('span', { className: 'md-muted' }, '可通过 SSH 自动采集，也可以手动装卡。')) :
            profile ? h(DoradoEditor, { key: profile.id, model: profile, draft, reserved, locked, change, makeId: id, networks: references, devices,
              custom: customCard, setCustom: setCustomCard, setError }) : portPanel()),
        draft.kind !== 'switch' && !discardDefaults && draft.ports.length > 0 && h(PeerEditor, { device: draft, locked, change }),
        h('div', { className: 'md-form-bottom' },
          existing && confirm === existing.id ? h(React.Fragment, null,
            error && h('div', { role: 'alert', className: 'md-alert' }, error),
            h('strong', { className: 'md-delete-prompt' }, deviceRemovalMessage(existing, planDeviceRemoval(existing.id, devices, networks), existingInDraft)),
            button('取消删除', () => setConfirm(null), '', { disabled: locked }),
            button('确认删除', () => removeDevice(existing), 'md-danger', { disabled: existingDeleteLocked, 'data-testid': 'mt-device-confirm' }))
            : h(React.Fragment, null,
              existing && button('删除设备', () => { setConfirm(existing.id); setError('') }, 'md-danger md-delete-left', {
                disabled: existingDeleteLocked, title: existingInUse && !onDelete ? '请先从组网中移除设备' : '删除设备', 'data-testid': 'mt-device-delete',
              }),
              error && h('div', { role: 'alert', className: 'md-alert' }, error),
              button('取消', () => open(null), '', { disabled: locked, 'data-testid': 'mt-device-cancel' }),
              h('button', { type: 'submit', className: 'md-btn' + (joining ? '' : ' md-primary'), disabled: cannotSave,
                'data-testid': 'mt-device-save' }, pending && waitMark(h), pending ? '保存中…' : '保存设备'),
              joining && button('保存并加入「' + addToNetwork + '」', e => submit(e, true), 'md-primary md-join', {
                disabled: cannotSave || !hasPorts, 'data-testid': 'mt-device-join',
                title: hasPorts ? '返回组网草稿，接线后保存组网' : '请先采集或添加端口',
              }))))
    }

    const waiting = migration?.entries.filter(p => p.status !== 'bound').length || 0
    const previewOpen = importing ?? (!devices.length && !!waiting)
    const add = h('div', { className: 'md-row', style: { justifyContent: 'center' } },
      ProfileImport && button(iconLabel('link', waiting ? '待确认连接 · ' + waiting : '复用连接'), () => {
        setTargetProfile('')
        setImporting(!previewOpen)
      }, '', { disabled: locked, 'aria-expanded': previewOpen }),
      button(iconLabel('add', '添加设备'), () => open(newDevice('host')), 'md-primary', { disabled: locked, 'data-testid': 'mt-device-add' }))
    const picker = previewOpen && ProfileImport && h(ProfileImport, {
      key: targetProfile + ':' + (migration?.token || ''), target: targetProfile, active, locked, migration, onMigrate, onReload,
      onCancel: () => { setImporting(false); setTargetProfile('') }, onPick: importDevice,
    })
    const words = keyOf(query).split(/\s+/).filter(Boolean)
    const rows = React.useMemo(() => {
      const conflicts = new Map()
      for (const row of wireStatuses || []) {
        if (row.state !== 'diff') continue
        const affected = new Set([row.left, row.right, row.actual].map(end => end?.end.deviceId))
        for (const id of affected) if (id) conflicts.set(id, (conflicts.get(id) || 0) + 1)
      }
      return devices.map(device => libraryEntry(device, uses(device), conflicts))
    }, [devices, networks, wireStatuses])
    const filtered = rows.filter(({ device: d, refs, flags }) => {
      if (stateFilter && !flags[stateFilter]) return false
      if (kindFilter && d.kind !== kindFilter) return false
      if (!words.length) return true
      const fields = [d.name, d.address, d.model, title(d), d.hostDiscovery?.system?.product, kinds[d.kind], ...refs.map(n => n.name)].join(' ').toLowerCase()
      return words.every(word => fields.includes(word))
    })
    const failed = filtered.filter(row => row.flags.failed).map(row => row.device)
    return h('div', { className: 'mt-devices' + (draft ? '' : ' md-library'), ref: page },
      h('style', null, css + switchEditorCss),
      h('div', { className: 'md-page' }, draft && operationProgress, draft ? form() : h(React.Fragment, null,
        error && h('div', { className: 'md-alert', role: 'alert' }, error),
        migration?.error && !picker && h('div', { className: 'md-alert' }, migration.error, button('重新读取', onReload)),
        targetDevices.length > 0 && h('div', { className: 'md-card md-row md-import', 'aria-label': '任务引用的设备' },
          h('strong', null, '任务引用的设备'),
          targetDevices.map(item => {
            const d = devices.find(d => d.kind === item.kind && d.id === item.device_id)
            return button(kinds[item.kind] + ' · ' + (item.name || d?.name || item.device_id) + (d ? '' : '（已移除）'),
              () => open(d), '', { key: item.kind, disabled: locked || !d })
          }), button('关闭', () => setTargetDevices([]))),
        devices.length === 0
          ? h(React.Fragment, null, picker, h('div', { className: 'md-empty' },
            h('div', { className: 'md-gallery' }, ...['host', 'switch', 'array'].map(kind => manualDeviceImage(h, { kind, model: templates[kind].model }))),
            h('h3', null, '添加第一台设备'), h('div', { className: 'md-muted' }, '添加主机、阵列或交换机，再选择两台以上设备组网。'), add))
          : h(React.Fragment, null,
            h('div', { className: 'md-heading md-row md-between' },
              h('div', { className: 'md-row' }, h('h3', null, '设备库'), h('span', { className: 'md-muted md-count' }, (filtered.length !== devices.length ? filtered.length + ' / ' : '') + devices.length + ' 台')), add),
            picker,
            h('div', { className: 'md-filters', role: 'search', 'aria-label': '筛选设备' },
              h('label', { className: 'md-search' }, deskIcon(h, 'search', 16),
                h('input', { value: query, type: 'search', 'aria-label': '搜索设备', placeholder: '名称、管理地址、型号或组网',
                  onChange: e => setQuery(e.target.value) })),
              h('select', { value: kindFilter, 'aria-label': '筛选设备类型', onChange: e => setKindFilter(e.target.value) },
                h('option', { value: '' }, '全部类型'), options(kinds)),
              h('select', { value: stateFilter, 'aria-label': '筛选设备状态', onChange: e => setStateFilter(e.target.value) },
                h('option', { value: '' }, '全部状态'), options(libraryFilters)),
              (query || kindFilter || stateFilter) && button('清除筛选', clearFilters, 'md-light'),
              !!failed.length && onRefresh && button(iconLabel('refresh', '重试失败项 · ' + failed.length),
                () => onRefresh(failed), 'md-retry', { disabled: locked, title: '仅重试当前列表中的采集失败设备' })),
            !filtered.length && h('span', { role: 'status', className: 'md-muted' }, '没有匹配的设备'),
            h('div', { className: 'md-grid' }, filtered.map(card))))))
  }
}
