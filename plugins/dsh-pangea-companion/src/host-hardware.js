import { hostPanel, hostProfile, hostPortGroups } from './host-panel.js'
import { hostInterfaceText } from './host-discovery.js'
import { displayPortLink } from './dorado-editor.js'

const links = { up: 'UP', down: 'DOWN', unknown: '未知' }
const realSlot = port => port.hostPlacement?.slot || port.hostObserved?.slot || ''
const realPort = port => port.hostPlacement?.portName || port.hostObserved?.portName || ''

export function createHostHardware(React) {
  const h = React.createElement
  return function HostHardware({ device, change, locked, frontImage, renderLocate }) {
    const [selected, select] = React.useState('')
    const [front, setFront] = React.useState(false)
    const model = hostProfile(device)
    const scan = device.hostDiscovery
    const vm = model.id === 'virtual'
    const groups = hostPortGroups(device)
    const port = device.ports.find(p => p.id === selected) || device.ports.find(p => p.hostObserved?.collectedAt === scan?.collectedAt) || device.ports[0]
    const obs = port?.hostObserved
    const stale = obs && (scan?.failedAt || obs.collectedAt !== scan?.collectedAt)
    const group = groups.find(g => g.ports.includes(port))
    const slot = port && (realSlot(port) || (group?.located ? group.bay : ''))
    const uniqueNumber = Number.isInteger(obs?.devPort) && group?.ports.every(p => p === port || p.hostObserved?.devPort !== obs.devPort)
    const label = port && (realPort(port) || (!vm && uniqueNumber ? 'P' + obs.devPort : ''))
    const name = obs?.name || port?.name
    const link = port && displayPortLink(device, port)
    const card = obs?.model || group?.manualType
    const listId = 'hp-locations-' + device.id
    const system = scan?.system
    const slots = [...new Set([...model.slots, ...(device.slots || []).map(s => s.name), ...device.ports.map(realSlot).filter(Boolean)])]
    const selectPort = (p, shortLabel, bay) => h('button', {
      type: 'button', key: p.id, 'data-port-id': p.id, className: 'hh-jack',
      title: [bay, p.hostObserved?.name || p.name, links[displayPortLink(device, p)]].filter(Boolean).join(' · '),
      'aria-label': '查看网口 ' + (p.hostObserved?.name || p.name), 'aria-pressed': p.id === port?.id, onClick: () => select(p.id),
    }, h('i', { className: 'hh-socket', 'aria-hidden': true },
      h('i', { className: 'md-led', 'data-link': displayPortLink(device, p) })), h('span', null, shortLabel))
    function assign(patch) {
      const mapped = { slot: '', portName: '', ...port.hostPlacement, ...patch }
      const hostPlacement = patch && (mapped.slot.trim() || mapped.portName.trim()) ? mapped : undefined
      change({ ports: device.ports.map(p => p === port ? { ...p, hostPlacement } : p) })
    }
    const data = [
      ['设备报告', [system?.vendor, system?.product, system?.version].filter(Boolean).join(' · ')],
      ['接口名', obs?.name && obs.name !== port?.name ? obs.name + '（原标签 ' + port.name + '）' : obs?.name],
      ['PCI 地址', obs?.bdf], ['驱动', obs?.driver], ['永久 MAC', obs?.permanentMac], ['当前 MAC', obs?.currentMac], ['WWPN', obs?.wwpn],
      ['LACP 成员', obs?.lacp && obs.bond + ' · 本端 ' + obs.lacp.actorPort + ' ↔ 对端 ' + obs.lacp.partnerPort],
      ['LLDP 缓存', obs?.lldpIssue ? (obs.lldpIssue === 'multiple' ? '多个邻居' : '记录不完整')
        : obs?.lldpNeighbor && [obs.lldpNeighbor.systemName || obs.lldpNeighbor.chassisId, obs.lldpNeighbor.portId].join(' · ')],
      ['上报槽位', obs?.slot], ['端口标识', obs?.portName], ['dev_port', obs?.devPort],
    ].filter(([, value]) => value || value === 0)
    const details = port && h('section', { className: 'hh-selection', key: port.id, 'aria-label': '选中网口' },
      h('div', { className: 'md-row md-between hh-strip' },
        h('div', { className: 'hh-name' },
          h('strong', null, name),
          h('span', { className: 'hh-link', 'data-link': link },
            h('i', { className: 'md-led', 'data-link': link, 'aria-hidden': true }), links[link]),
          (slot || label) && h('span', { className: 'hh-at' }, [slot, label].filter(Boolean).join(' · '))),
        renderLocate?.(device, port, locked)),
      card && h('div', { className: 'hh-model' }, card),
      obs && h('div', { className: 'md-muted hh-facts' }, stale ? '本次未采到 · 保留上次的接线位置' :
        hostInterfaceText(obs) || (obs.wwpn ? 'WWPN · ' + obs.wwpn : '本次采集')),
      h('div', { className: 'hh-options' },
        data.length > 0 && h('details', null, h('summary', null, '卡件详情'),
          h('dl', null, data.map(([k, v]) => h('div', { key: k }, h('dt', null, k), h('dd', null, v))))),
        !vm && h('details', null, h('summary', null, port.hostPlacement ? '修改位置 · 已手动指定' : '修正槽位和端口'),
          h('div', { className: 'hh-adjust' },
            h('label', { className: 'md-field' }, '卡槽', h('input', { list: listId, disabled: locked,
              value: port.hostPlacement?.slot || '', placeholder: obs?.slot || '如 SLOT 2', maxLength: 48,
              onChange: e => assign({ slot: e.target.value }) })),
            h('datalist', { id: listId }, slots.map(s => h('option', { key: s, value: s }))),
            h('label', { className: 'md-field' }, '插口标记', h('input', { disabled: locked,
              value: port.hostPlacement?.portName || '', placeholder: obs?.portName || '如 P0', maxLength: 24,
              onChange: e => assign({ portName: e.target.value }) })),
            h('button', { className: 'md-btn', disabled: locked || !port.hostPlacement, type: 'button',
              onClick: () => assign(null) }, '恢复自动')))))
    return h('div', { className: 'md-card md-column hh-editor' },
      h('div', { className: 'md-row md-between hh-head' },
        h('div', { className: 'md-row' }, h('h4', null, model.label),
          scan && h('span', { className: 'md-tag' }, device.model === model.id ? '手动指定' :
            model.id === 'generic' ? '通用面板' : '自动识别')),
        !vm && h('div', { className: 'hh-tabs' }, ['接线面', '正面示意'].map((name, i) =>
          h('button', { type: 'button', key: name, 'aria-pressed': front === !!i, onClick: () => setFront(!!i) }, name)))),
      front && !vm ? h('figure', null, frontImage,
        h('figcaption', { className: 'md-muted' }, '机箱外观示意 · 网卡位置见接线面')) :
        h(React.Fragment, null,
          h('div', { className: 'hh-caption' },
            h('span', null, [groups.length ? groups.length + ' 组' : '', device.ports.length + ' 个端口'].filter(Boolean).join(' · ')),
            h('span', null, '点选端口查看详情')),
          h('div', { className: 'hh-scroll', role: 'group', tabIndex: 0, 'aria-label': '端口面板' }, hostPanel(h, device, selectPort)),
          details || h('span', { className: 'md-muted' }, '已识别卡件，未发现可接线的网口。')))
  }
}

export const hostHardwareStyle = `
.mt-devices .md-columns.md-host-form { grid-template-columns:minmax(246px,.37fr) minmax(0,1fr); }
.mt-devices .hh-editor,.mt-devices .hh-options { min-width:0; overflow-wrap:anywhere; }
.mt-devices .hh-editor .hh-head h4 { color:var(--pangea-ink,#1d3555); font-size:16px; }
.mt-devices .hh-tabs { display:flex; padding:3px; background:#edf2f7; border-radius:8px; flex-shrink:0; }
.mt-devices .hh-tabs button { font:inherit; font-size:12px; color:#495f75; background:none; border:0; border-radius:6px; padding:5px 12px; cursor:pointer; }
.mt-devices .hh-tabs button:hover { color:var(--pangea-link,#075fd4); }
.mt-devices .hh-tabs button[aria-pressed=true] { background:white; color:var(--pangea-link,#075fd4); font-weight:600; box-shadow:0 1px 4px #1e37481a; }
.mt-devices .hh-caption { font-size:12px; color:#5c7186; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:5px; margin-bottom:-5px; }
.mt-devices .hh-caption span:first-child { color:#354f68; font-weight:540; }
.mt-devices .hh-scroll { min-width:0; max-width:100%; overflow:auto; scrollbar-width:thin; scrollbar-color:#b3c3d1 transparent; }
.mt-devices .hh-editor figure { text-align:center; margin:28px 0; }
.mt-devices .hh-editor figure .mt-device-image { width:100%; max-width:650px; height:auto; margin-bottom:15px; }
.mt-devices .hp-face { --hp-min-port:40px; }
.mt-devices .hh-jack {
  cursor:pointer; min-width:0; min-height:39px; max-width:100%; padding:4px 2px 2px; border:1px solid #b4b6b8;
  display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px;
  color:#365270; background:linear-gradient(#f8f8f8,#dbdcdd); border-radius:3px; font:600 11px/1.2 ui-monospace,monospace;
}
.mt-devices .hh-jack span { display:block; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mt-devices .hh-socket {
  position:relative; display:block; width:19px; height:13px; border:1px solid #83878b; border-radius:2px;
  background:linear-gradient(#284663 55%,#4b6983); box-shadow:0 0 0 1px #4b6983,0 2px white,inset 0 1px 2px #284764ac;
}
.mt-devices .hh-socket::before {
  content:""; position:absolute; bottom:1px; left:2px; width:13px; height:3px;
  background:repeating-linear-gradient(90deg,#e1b666 0 1px,transparent 1px 2px);
}
.mt-devices .hh-socket .md-led {
  position:absolute; right:-6px; top:-4px; width:7px; height:7px; border:1px solid #5f666d; background:#f4f4f4;
  border-radius:50%; box-shadow:0 0 0 1px white;
}
.mt-devices .hh-socket .md-led[data-link=up] { background:#13be63; border-color:#076a3a; box-shadow:0 0 0 1px white,0 0 5px #13be6366; }
.mt-devices .hh-socket .md-led[data-link=down] { background:#646970; border-color:#646970; height:3px; border-radius:2px; }
.mt-devices .hh-editor .hh-jack:hover { border-color:var(--pangea-blue,#0868ee); background:var(--pangea-blue-soft,#e9f2ff); }
.mt-devices .hh-editor .hh-jack[aria-pressed=true] { color:var(--pangea-link,#075fd4); border-color:var(--pangea-link,#075fd4); background:var(--pangea-blue-soft,#e9f2ff); box-shadow:inset 0 0 0 1px var(--pangea-link,#075fd4); }
.mt-devices .hh-editor .hh-jack:focus-visible { outline:2px solid #153d5f; outline-offset:0; }
.mt-devices .hh-selection { padding:13px 15px 8px; border-radius:8px; background:#f7fafd; border:1px solid #dbe5ee; display:grid; grid-template-columns:minmax(0,1fr); gap:4px; }
.mt-devices .hh-name { display:flex; gap:10px; flex-wrap:wrap; align-items:center; font-size:13px; min-width:0; }
.mt-devices .hh-name strong { font:650 16px ui-monospace,"Cascadia Mono",monospace; color:var(--pangea-ink,#1d3555); }
.mt-devices .hh-link { display:inline-flex; align-items:center; gap:6px; color:#5c7186; font-size:11px; font-weight:600; }
.mt-devices .hh-link[data-link=up] { color:#087454; }
.mt-devices .hh-link[data-link=down] { color:#a65223; }
.mt-devices .hh-link .md-led { width:7px; height:7px; }
.mt-devices .hh-at { border-left:1px solid #d5e0e9; padding-left:10px; color:#445f77; font-size:12px; }
.mt-devices .hh-editor .hh-model { font-size:13px; color:#284560; }
.mt-devices .hh-editor .hh-facts { font-variant-numeric:tabular-nums; }
.mt-devices .hh-editor .hp-locator { display:flex; align-items:center; gap:6px; }
.mt-devices .hh-editor .hh-strip .hp-locator select { width:auto; min-height:32px; font-size:12px; border-color:#c6d5e2; }
.mt-devices .hh-editor .hp-locator button.md-btn { min-height:32px; font-size:12px; font-weight:600; padding-inline:10px; }
.mt-devices .hh-editor .hp-locator button.md-use::before { margin-right:2px; background:var(--pangea-blue,#0868ee); }
.mt-devices .hh-editor .hp-locator button:not(.md-use) { color:#974e19; border-color:#e9c194; background:#fff8ec; }
.mt-devices .hh-options { display:flex; align-items:start; flex-wrap:wrap; gap:5px 20px; margin-top:5px; border-top:1px solid #dfe8f1; padding-top:4px; font-size:12px; }
.mt-devices .hh-options:empty { display:none; }
.mt-devices .hh-options details[open] { flex:1 1 100%; }
.mt-devices :is(.hh-options,.hh-more,.hh-correction) summary { display:flex; align-items:center; gap:8px; list-style:none; color:#096f6b; cursor:pointer; padding:6px 0; font-size:13px; font-weight:500; }
.mt-devices :is(.hh-options,.hh-more,.hh-correction) summary::before { content:""; width:6px; height:6px; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(-45deg); flex:none; }
.mt-devices :is(.hh-options,.hh-more,.hh-correction) details[open]>summary::before,.mt-devices :is(.hh-more,.hh-correction)[open]>summary::before { transform:rotate(45deg); }
.mt-devices .hh-correction summary { padding:0; }
.mt-devices .hh-correction[open] .md-field { margin-top:9px; }
.mt-devices .hh-options dl { margin:4px 0; display:grid; grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr)); gap:6px 20px; }
.mt-devices .hh-options dl div { display:grid; grid-template-columns:74px minmax(0,1fr); }
.mt-devices .hh-options dt { color:#5c7186; }
.mt-devices .hh-options dd { margin:0; font-family:ui-monospace,"Cascadia Mono",monospace; color:#243f56; }
.mt-devices .hh-adjust { display:flex; gap:10px; flex-wrap:wrap; align-items:end; padding-block:6px; }
.mt-devices .hh-adjust label { flex:1 1 105px; }
.mt-devices .hh-more { min-width:0; padding:6px 17px; background:white; border:1px solid #dbe4ec; border-radius:9px; }
.mt-devices .hh-more .md-card { border:0; padding:10px 2px; box-shadow:none; }
@container(max-width:980px) {
  .mt-devices .md-columns.md-host-form { grid-template-columns:minmax(0,1fr); }
  .mt-devices .md-host-form .md-column.md-basic { grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px 16px; align-items:end; }
  .mt-devices .md-basic :is(.md-basic-title,.md-host-scan,.md-use) { grid-column:1/-1; }
  .mt-devices .md-host-form .md-basic .hh-correction { grid-area:3 / 2; align-self:center; }
  .mt-devices .md-column.md-basic .md-host-scan { grid-template-columns:repeat(2,minmax(0,1fr)); align-items:end; }
  .mt-devices .md-host-scan :is(.md-muted,.md-scan-warn) { grid-column:1/-1; }
  .mt-devices .md-host-scan .md-scan-log { flex-direction:row; flex-wrap:wrap; align-items:center; gap:6px 12px; }
  .mt-devices .md-host-scan .md-scan-log .md-light { margin:0 0 0 auto; }
}
@container(max-width:600px) {
  .mt-devices .md-host-form .md-column.md-basic,.mt-devices .md-column.md-basic .md-host-scan { grid-template-columns:minmax(0,1fr); gap:11px; }
  .mt-devices .md-host-form .md-basic .hh-correction { grid-area:auto; }
  .mt-devices .md-host-scan .md-scan-log { gap:1px; align-items:flex-start; flex-direction:column; }
  .mt-devices .md-host-scan .md-scan-log .md-light { margin:3px 0 0; }
  .mt-devices .hh-selection { padding:11px 12px 6px; }
}
`
