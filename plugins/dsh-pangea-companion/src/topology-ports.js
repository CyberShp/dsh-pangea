import { inspectionBanks } from './topology-map.js'
import { manualDeviceImage } from './manual-devices.js'
import { hostPortGroups, hostProfile, hasHostPanel } from './host-panel.js'
import { arrayMacText, cardObservation, portObservationText, portState } from './dorado-editor.js'
import { portStateText } from './dorado-discovery.js'
import { pendingPortLabels, sameSocket, socketKey } from './manual-wiring.js'
import { deskIcon } from './verification-workspace-ui.js'

// Treat the prefix as part of the socket identity, including stack members
// and breakout numbers. Never regenerate a port from its number on screen.
function switchGroups(device) {
  const groups = []
  for (const port of device.ports) {
    const prefix = /^(.+\/)\d+(?::\d+)?$/.exec(port.name)?.[1] || ''
    let group = groups.at(-1)
    if (!group || group.ports.length === 24 || prefix !== group.prefix) {
      group = { prefix, ports: [] }
      groups.push(group)
    }
    group.ports.push(port)
  }
  return groups
}

// Only a registered cable occupies a socket. Keep independent observations
// alongside it, even if another cable was already registered on that port.
function references(statuses, device) {
  const result = new Map()
  const add = (x, item, peer, role) => {
    if (x.device.id !== device.id) return
    if (!result.has(x.port.id)) result.set(x.port.id, [])
    result.get(x.port.id).push({ item, peer, role })
  }
  for (const item of statuses) {
    const { left, right, actual } = item
    const mismatch = actual && !sameSocket(actual.end, right.end)
    add(left, item, right, '')
    add(right, item, left, mismatch ? '登记' : '')
    if (mismatch) add(actual, item, left, '实测')
  }
  return result
}

const tag = ({ item, role }) => '#' + item.number + (role ? ' ' + role : '')
const tone = ({ item, role }) => role === '实测' ? 'seen' : item.state
const portName = x => x.device.kind === 'array' && x.slot && /^P\d+$/i.test(x.port.name)
  ? x.slot + '.' + x.port.name : x.label.slice(x.device.name.length + ' · '.length)
const bankName = name => name ? name + ' 控制器' : '其他位置'

export function renderTopologyPorts(h, { device, statuses, endpoints, inspector, setInspector, active, busy,
  replacement, setReplacement, onSelect, onBack, onEditWire, onRewire, onEditDevice, onDeleteDevice, renderLocate }) {
  const array = device.kind === 'array'
  const sw = device.kind === 'switch'
  const host = device.kind === 'host'
  const profile = hasHostPanel(device) ? hostProfile(device) : null
  const model = profile?.label || device.model || (sw ? '交换机' : host ? '主机' : '存储阵列')
  const editing = !!(inspector.editing && active && !active.missing)
  const button = (label, onClick, attrs, glyph) => h('button', { type: 'button', disabled: busy, onClick, ...attrs },
    glyph && deskIcon(h, glyph, 15), label)
  const pair = (label, value, style) => h('div', { className: 'tp-pair' },
    h('small', null, label), h('strong', { 'data-tone': style }, value || '—'))
  const lamp = row => h('strong', { className: 'tp-led', 'data-link': row.link }, row.status)

  const refs = references(statuses, device)
  const banks = array ? inspectionBanks(device) : []
  const desired = (editing && replacement?.deviceId === device.id && replacement.portId) || inspector.portId
  const bank = banks.find(b => b.cards.some(g => g.ports.some(p => p.id === desired))) ||
    banks.find(b => b.name === inspector.controller) || banks[0]
  const groups = array ? bank?.cards || [] : sw ? switchGroups(device) : hostPortGroups(device)
  const query = inspector.search?.trim().toLowerCase()
  const counts = new Map()
  const rows = new Map()
  for (const group of groups) {
    for (const port of group.ports) {
      const end = { deviceId: device.id, portId: port.id }
      const x = !port.displayOnly && endpoints.get(socketKey(end))
      const state = portState(device, port)
      const status = portStateText(state)
      const wires = refs.get(port.id) || []
      const occupied = wires.some(r => r.role !== '实测')
      const available = !!x && !occupied && device.id !== active?.left?.device.id
      const current = state !== 'stale' && !x?.failedAt && !port.displayOnly
      const observed = current && port.observed
      const name = x ? portName(x) : port.name
      const tags = wires.map(tag).join(' / ')
      const hint = [device.name, name, status, tags, !occupied && '未登记'].filter(Boolean).join(' · ')
      const matches = !query || [hint, state === 'down' && 'LINK_DOWN', observed?.linkStatus, port.observed?.slotPort, observed?.portId, observed?.nic, observed?.vrf,
        observed?.mac, observed?.ifconfigMac, observed?.reportedName, group.bay, group.name, ...wires.map(r => r.peer.label)].join(' ').toLowerCase().includes(query)
      rows.set(port.id, { group, port, end, name, wires, tags, hint, occupied, available, matches, observed, current,
        status, link: x?.link || 'unknown', collectedAt: x?.collectedAt, failedAt: x?.failedAt })
      counts.set(status, (counts.get(status) || 0) + 1)
    }
  }
  const visible = [...rows.values()].filter(r => r.matches)
  const selected = visible.find(r => r.port.id === desired) ||
    visible.find(r => r.wires.some(w => w.role === '实测')) || visible.find(r => r.occupied) || visible[0]
  const target = editing && replacement?.deviceId === device.id && rows.get(replacement.portId)
  const canApply = !!(onRewire && target?.available && target.matches)
  const taken = editing && active.actual?.device.id === device.id && !sameSocket(active.actual.end, active.right.end) &&
    refs.get(active.actual.port.id)?.some(r => r.role !== '实测')
  const groupRows = group => group.ports.map(port => rows.get(port.id)).filter(r => r.matches)
  function pick(row) {
    if (busy || (editing && !row.available)) return
    if (editing) setReplacement(row.end)
    setInspector({ ...inspector, controller: bank?.name, portId: row.port.id })
  }
  function changeBank(name) {
    if (editing) setReplacement(null)
    setInspector({ ...inspector, controller: name, portId: undefined, search: '' })
  }

  function contact(row) {
    const { port, group, hint, tags, wires, available, occupied } = row
    const picked = selected === row
    const seen = wires.some(w => w.role === '实测')
    const saved = wires.some(w => w.role === '登记')
    const prefix = group.prefix || ''
    const name = sw ? port.name.slice(prefix.length) : host ? port.hostObserved?.name || port.name :
      group.name ? port.name.replace(/^.*[./:]([Pp]\d+)$/, '$1') : port.name
    const line = wires.find(w => w.item.index === active?.index) || wires[0]
    return button([
      h('b', { key: 'name' }, prefix && h('i', { className: 'tp-sr' }, prefix), name),
      h('i', { key: 'jack', className: 'tp-jack', 'data-link': row.link, 'aria-hidden': true }),
      h('strong', { key: 'link', className: sw && row.link === 'up' ? 'tp-sr' : 'tp-led', 'data-link': row.link }, row.status),
      h('small', { key: 'wire', className: !tags && row.link !== 'up' ? 'tp-sr' : undefined }, tags || '未登记'),
    ], () => pick(row), { key: port.id, title: hint, 'aria-label': hint, 'data-tp-port': socketKey(row.end),
      'data-mark': picked ? 'located' : seen ? 'seen' : saved ? 'recorded' : undefined,
      'data-tone': line ? tone(line) : row.link === 'down' ? 'down' : undefined,
      'aria-pressed': editing ? sameSocket(replacement, row.end) : picked, 'data-registered': occupied,
      disabled: busy || (editing && !available) })
  }

  function groupView(group, i) {
    const items = groupRows(group)
    if (!items.length && query) return null
    const card = array && cardObservation(device, group)
    const label = sw ? [items[0]?.name, items.length > 1 && items.at(-1).name].filter(Boolean).join(' – ') :
      group.bay || group.name || group.label
    const note = array ? [card.label, card.state === '旧记录' && card.state, card.present && !items.length && '未采到端口'].filter(Boolean).join(' · ') :
      sw ? '已登记 ' + items.filter(row => row.occupied).length + ' 口' :
        group.manualType || (group.cards.length ? group.cards.length + ' 个 PCI 功能未关联端口' : '')
    return h('section', { key: i, className: 'tp-group', 'data-empty': !items.length,
      'data-active': selected?.group === group, title: card?.detail },
      h('div', { className: 'tp-group-title' }, h('b', null, label), h('small', null, note)),
      items.length > 0 && h('div', { className: 'ts-ports' }, items.map(contact)))
  }

  function mappingTable(group) {
    const headers = array ? ['物理口', 'Slot-Port', '内核网卡', 'VRF'] : ['网卡', '位置', '速率', 'Bond']
    return h('section', { className: 'tp-map' },
      h('b', null, (group.bay || group.name || group.label) + ' 端口映射'),
      h('div', { className: 'tp-table' }, h('table', null,
        h('thead', null, h('tr', null, [...headers, '链路', '对端', '接线'].map(s => h('th', { key: s }, s)))),
        h('tbody', null, groupRows(group).map(row => {
          const { observed, port, wires } = row
          const nic = row.current && port.hostObserved
          const cells = array ? [row.name, observed?.slotPort, observed?.nic || (observed?.reportedName && 'Name ' + observed.reportedName + '（未核实）'), observed?.vrf] :
            [port.hostObserved?.name || port.name, port.hostPlacement?.portName || nic?.portName,
              nic?.speedMbps && nic.speedMbps + ' Mbps', nic?.bond]
          return h('tr', { key: port.id, 'data-current': row === selected, onClick: () => pick(row) },
            ...cells.map((value, i) => h('td', { key: i }, value || '—')),
            h('td', null, lamp(row)), h('td', null, wires.map(r => r.peer.label).join(' / ') || '—'),
            h('td', null, wires.length ? wires.map(r => h('strong', { key: r.item.index, className: 'tp-badge', 'data-tone': tone(r) },
              tag(r), !r.role && ' ' + r.item.label)) : '未登记'))
        })))))
  }

  function wireDetail({ item, peer, role }) {
    const mismatch = item.actual && !sameSocket(item.actual.end, item.right.end)
    return h('section', { key: item.index, className: 'tp-wire' },
      h('div', { className: 'tp-pair' }, h('b', null, '关联接线 #' + item.number, role && ' · ' + role),
        h('strong', { className: 'tp-badge', 'data-tone': item.state }, item.label)),
      button([h('small', { key: 'name' }, '对端 · ' + peer.device.name), h('b', { key: 'port' }, portName(peer))],
        () => onSelect(item.index), { className: 'tp-peer', title: '定位接线 #' + item.number }),
      mismatch && pair('登记对端', item.right.label, 'diff'),
      mismatch && pair('实测对端', item.actual.label, 'seen'),
      (item.reason || item.evidence) && h('div', { className: 'tp-note' }, [item.evidence, item.reason].filter(Boolean).join(' · ')))
  }
  function detail(row) {
    const { group, name, port, observed, wires } = row
    const capture = h('div', { className: 'ts-row' }, h('small', null, name + ' · ' + portObservationText(device, port)))
    return h('div', { key: socketKey(row.end), className: 'tp-info' },
      h('small', null, device.name),
      h('div', { className: 'tp-pair' }, h('b', { className: 'tp-port-name' }, name), lamp(row)),
      array && bank.name && pair('控制器', bank.name + ' 控'),
      array && pair('卡件', [group.name || group.label, cardObservation(device, group).label].filter(Boolean).join(' · ')),
      array && pair('Slot-Port', observed?.slotPort),
      observed?.linkStatus && pair('链路状态', observed.linkStatus, row.link === 'down' ? 'down' : undefined),
      array && pair('Port ID', observed?.portId),
      array && pair('内核网卡', observed?.nic),
      observed?.reportedName && pair('Name（未核实）', observed.reportedName),
      array && observed && pair('MAC', arrayMacText(observed)),
      array && pair('VRF', observed?.vrf),
      observed?.bond && pair('Bond', observed.bond),
      host && pair('位置', group.bay),
      row.failedAt ? pair('最近采集', '采集失败', 'diff') : row.collectedAt &&
        pair('设备采集', new Date(row.collectedAt).toLocaleString('zh-CN', { hour12: false })),
      observed ? h('details', null, h('summary', null, '采集详情'), capture) : capture,
      host && !editing && renderLocate?.(device, port),
      !editing && (wires.length ? wires.map(wireDetail) : h('div', { className: 'tp-note' }, '此端口尚未登记接线。')))
  }

  function actions() {
    if (editing) {
      return h('div', { className: 'tp-actions' },
        button('取消', () => onSelect(active.index)),
        button('应用到草稿', () => !busy && canApply && onRewire(active.index, active.left.end, target.end),
          { className: 'mt-primary', disabled: busy || !canApply, title: !canApply && taken ? '端口已被占用' : undefined }))
    }
    const wire = selected?.wires.find(r => r.item.index === active?.index) || selected?.wires[0]
    if (!wire) return null
    return h('div', { className: 'tp-actions' },
      button('定位 #' + wire.item.number, () => onSelect(wire.item.index), null, 'cursor'),
      onEditWire && !wire.item.missing && button(wire.item.state === 'diff' ? '预览改接' : '编辑对端',
        () => onEditWire(wire.item.index), { className: 'mt-primary' }, 'pen'))
  }

  const slots = bank?.cards.filter(g => g.name) || []
  const summary = array && bank ? [bankName(bank.name), slots.length + ' 个槽位',
    slots.filter(g => g.observed || g.ports.length).length + ' 张接口卡', rows.size + ' 个端口位置'].join('　·　') :
    rows.size + ' 个端口　·　' + [...rows.values()].filter(r => r.occupied).length + ' 口已登记'
  const pending = array && pendingPortLabels(device)
  const logical = device.hostDiscovery?.logical
  const fromWire = active && [active.left, active.right, active.actual].some(x => x?.device.id === device.id)
  return h('div', { className: 'tp-panel', 'data-kind': device.kind },
    h('div', { className: 'tp-face' },
      h('div', { className: 'tp-head' },
        manualDeviceImage(h, device),
        h('div', { className: 'tp-title' }, h('b', null, device.name), h('small', null, model)),
        banks.length > 1 && h('div', { className: 'ts-seg' }, banks.map(b =>
          button(bankName(b.name), () => changeBank(b.name), { key: b.name, 'aria-pressed': b === bank }))),
        !editing && (onEditDevice || onDeleteDevice) && h('div', { className: 'tp-config' },
          onEditDevice && button('编辑设备', () => onEditDevice(device), { className: 'ts-ghost' }),
          onDeleteDevice && button('删除设备', () => onDeleteDevice(device),
            { className: 'ts-ghost ts-danger', 'aria-label': '删除设备 ' + device.name }))),
      h('div', { className: 'tp-body' },
        h('div', { className: 'tp-bar' }, h('b', null, summary),
          rows.size > 0 && h('input', { type: 'search', disabled: busy, value: inspector.search || '', 'aria-label': '搜索当前面板端口',
            placeholder: '搜索端口、网卡、线号或状态', onChange: e => {
              setInspector({ ...inspector, search: e.target.value })
            } })),
        h('div', { className: 'tp-groups' }, groups.map(groupView)),
        !visible.length && h('p', null, query ? '当前面板没有匹配的端口' : '暂无可用端口'),
        selected && !sw && mappingTable(selected.group),
        sw && h('div', { className: 'tp-summary' }, [...counts].map(([label, n]) => h('span', { key: label }, label + ' ' + n))),
        pending?.length > 0 && h('div', { className: 'tp-note' }, '待定位　' + pending.join('　·　')),
        logical?.length > 0 && h('div', { className: 'tp-note' }, '逻辑接口（不可接线）　',
          logical.map(port => [port.name, port.kind, port.parent].filter(Boolean).join(' · ')).join('　/　')))),
    h('aside', { className: 'ts-dock', 'aria-label': '端口详情' },
      h('div', { className: 'tp-head' }, h('b', null, editing ? '预览改接 #' + active.number : '端口详情'),
        fromWire && !editing && button('返回接线', () => onSelect(active.index), { className: 'ts-ghost' }),
        button('×', onBack, { className: 'ts-ghost', 'aria-label': '返回拓扑' })),
      editing && h('div', { className: 'tp-preview' }, pair('本端', active.left.label), pair('登记对端', active.right.label, 'diff'),
        h('div', { className: 'tp-note' }, canApply ? '拟改接到 ' + device.name + ' · ' + target.name :
          taken ? '实测端口已占用，请核对接线。' : '请选择未占用的端口。')),
      selected && detail(selected), actions()))
}

export const topologyPortsCss = `
.mt-work .tp-panel { display:flex; gap:14px; flex:1; min-height:0; min-width:0; margin:0 18px 17px; overflow-wrap:anywhere }
.mt-work .tp-panel :is(.tp-face,.ts-dock) { display:flex; flex-direction:column; background:white; min-width:0; min-height:0;
  max-height:none; border:1px solid var(--edge); border-radius:14px; overflow:hidden; padding:0; box-shadow:0 2px 6px #1a365607 }
.mt-work .tp-panel .tp-face { flex:1; container:tp-face / size }
.mt-work .tp-panel .ts-dock { flex:0 0 clamp(265px,24cqw,360px); overflow:auto }
.tp-panel .tp-head,.tp-panel .tp-bar,.tp-panel .tp-group-title,.tp-panel .tp-pair,.tp-panel .tp-actions,.tp-panel .tp-summary {
  display:flex; gap:9px; align-items:center; justify-content:space-between }
.tp-panel .tp-head { padding:10px 17px; min-height:56px; flex:none; border-bottom:1px solid var(--edge); flex-wrap:wrap }
.tp-panel .tp-head b { font-size:16px }
.tp-panel .tp-title { flex:1 1 120px }
.tp-panel .tp-config { display:flex; flex-wrap:wrap; margin-left:auto }
.mt-work .tp-panel .ts-seg { flex-wrap:wrap }
.tp-panel .tp-title small { display:block }
.tp-panel .tp-head .mt-device-image { width:98px; height:40px; object-fit:contain }
.tp-panel .tp-body,.tp-panel .tp-info { flex:1; min-height:120px; overflow:auto; scrollbar-width:thin; padding:16px 20px }
.tp-panel .tp-bar { margin-bottom:14px; flex-wrap:wrap }
.tp-panel .tp-bar input { font:inherit; max-width:100%; width:226px; padding:7px 10px; border:1px solid var(--edge); border-radius:8px; color:inherit; background:white }
.tp-panel .tp-groups { display:grid; grid-template-columns:minmax(0,1fr); gap:18px }
.tp-panel[data-kind=array] .tp-groups { grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px }
.tp-panel[data-kind=array] .tp-group { padding:10px; background:#f5f8fc; border:1px solid #ccd9e8; border-radius:9px }
.tp-panel[data-kind=array] .tp-group[data-active=true] { background:#f0f6ff; border-color:#82b5ff; box-shadow:0 0 0 2px #e5f0ff }
.tp-panel[data-kind=array] .tp-group[data-empty=true] { min-height:56px; color:var(--sub);
  background:repeating-linear-gradient(135deg,#f8fafd,#f8fafd 6px,#edf2f8 6px,#edf2f8 7px) }
.tp-panel .tp-group-title { flex-wrap:wrap }
.mt-work .tp-panel .ts-ports { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,120px),1fr)); gap:7px; margin-top:10px }
.mt-work .tp-panel[data-kind=array] .ts-ports { grid-template-columns:repeat(auto-fit,minmax(min(100%,55px),1fr)); gap:5px }
.mt-work .tp-panel[data-kind=switch] .ts-ports { grid-template-columns:repeat(12,minmax(0,1fr)) }
.mt-work .tp-panel [data-tone=seen] { --tone:#075fd4 }
.mt-work .tp-panel .ts-ports button { position:relative; min-height:88px; padding:8px 2px; border-radius:8px; gap:5px; white-space:normal;
  display:grid; justify-items:center; align-content:start; min-width:0; overflow-wrap:anywhere;
  grid-template-columns:minmax(0,1fr); line-height:1.3; opacity:1; background:#f7f9fc; color:#293f59 }
.mt-work .tp-panel[data-kind=switch] .ts-ports button { min-height:75px }
.mt-work .tp-panel[data-kind=array] .ts-ports button { background:white }
.mt-work .tp-panel .ts-ports button[data-tone] { background:color-mix(in srgb,var(--tone) 7%,white); border-color:color-mix(in srgb,var(--tone) 25%,white) }
.mt-work .tp-panel .ts-ports button:is([data-mark=located],[aria-pressed=true],:hover:enabled) { background:#edf5ff; border-color:white; box-shadow:0 0 0 2px var(--teal) }
.mt-work .tp-panel .ts-ports button:disabled { opacity:.68 }
.mt-work .tp-panel .ts-ports button b { font:600 13px/1.2 Consolas,monospace }
.mt-work .tp-panel .ts-ports button small { color:var(--tone,var(--sub)); font-size:11.5px; line-height:1.3 }
.tp-panel .tp-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
.tp-panel .tp-jack { display:block; width:25px; height:16px; border-radius:3px; background:#25384b; box-shadow:inset 0 0 0 1.5px #284663; position:relative }
.tp-panel .tp-jack:before,.tp-panel .tp-jack:after { content:''; position:absolute }
.tp-panel .tp-jack:before { left:3px; right:3px; bottom:2px; height:3px; background:repeating-linear-gradient(90deg,#cfb474 0 1px,transparent 1px 2px) }
.tp-panel .tp-jack:after { top:2px; right:2px; width:5px; height:4px; border-radius:1px; background:#8b98aa }
.tp-panel .tp-jack[data-link=up]:after { background:#56f5a7; box-shadow:0 0 3px #53db9e }
.tp-panel .tp-jack[data-link=down]:after { background:#fa6166 }
.tp-panel .tp-led { display:inline-flex; align-items:center; gap:4px; color:#4f6785; font-size:12px; font-weight:550 }
.tp-panel .tp-led:before { content:''; background:currentColor; width:6px; height:6px; border-radius:50%; flex:none }
.tp-panel .tp-led[data-link=up] { color:#087e61 }
.tp-panel .tp-led[data-link=down] { color:#b42f45 }
.tp-panel .tp-map { margin-top:21px; font-size:14px }
.tp-panel .tp-table { overflow:auto; border:1px solid var(--edge); border-radius:9px; margin-top:10px }
.tp-panel .tp-table table { width:100%; border-collapse:collapse; font-size:13px; text-align:left; color:#243751 }
.tp-panel .tp-table :is(td,th) { padding:8px 12px; line-height:1.5; white-space:nowrap; text-align:left }
.tp-panel .tp-table td { border-top:1px solid #e5ebf2 }
.tp-panel .tp-table td:first-child,.tp-panel .tp-port-name { font:600 13px/1.4 Consolas,monospace }
.tp-panel .tp-table th { background:#f7f9fc; color:var(--sub); font-weight:550 }
.tp-panel .tp-table tbody tr { cursor:pointer }
.tp-panel .tp-table tbody tr:hover,.tp-panel .tp-table [data-current=true] { background:#edf5ff; color:#175da9 }
.tp-panel .tp-table [data-current=true] td:first-child { box-shadow:inset 3px 0 #2075e6 }
.tp-panel .tp-badge { display:inline-block; padding:3px 8px; font-size:12px; border-radius:6px; font-weight:550; color:var(--tone); background:color-mix(in srgb,var(--tone) 8%,white) }
.tp-panel .tp-summary { margin-top:20px; padding:14px 0; border-top:1px solid var(--edge); flex-wrap:wrap; justify-content:flex-start; gap:18px; font-size:12px; color:var(--sub) }
.tp-panel .ts-dock .tp-head>b { flex:1 }
.tp-panel .ts-dock .tp-head button:last-child { padding-inline:6px; font-size:18px }
.tp-panel .tp-info { padding:15px 18px }
.tp-panel .tp-port-name { font-size:16px }
.tp-panel .tp-pair { padding:4px 0 }
.tp-panel .tp-pair strong { color:var(--tone,#263f5a); text-align:right; font-weight:550 }
.tp-panel .tp-pair small { flex:none }
.tp-panel .tp-info>.ts-row { margin:8px 0 }
.tp-panel .tp-info details { font-size:12px; margin-top:5px; color:var(--sub) }
.tp-panel .tp-info summary { color:var(--teal); cursor:pointer }
.tp-panel .tp-wire { padding-top:12px; margin-top:15px; border-top:1px solid var(--edge) }
.mt-work .tp-panel button.tp-peer { display:grid; min-width:0; text-align:left; width:100%; background:#f6f9fc; margin:9px 0; padding:10px 12px; gap:4px }
.mt-work .tp-panel button.tp-peer b { font:600 14px/1.4 Consolas,monospace }
.mt-work .tp-panel button.tp-peer:hover:enabled { background:var(--pale) }
.tp-panel .tp-note { font-size:12px; color:#375984; line-height:1.7; margin-top:12px; border-radius:8px; background:#f3f8ff; border:1px solid #d6e4f7; padding:10px 12px }
.tp-panel .tp-preview { border-bottom:1px solid var(--edge); padding:10px 16px }
.tp-panel .tp-actions { padding:13px 16px 15px; border-top:1px solid var(--edge); flex-wrap:wrap }
.tp-panel .tp-actions button { flex:1; white-space:nowrap }
@container tp-face (max-width:880px) {
  .tp-panel .tp-body { padding:13px }
  .tp-panel[data-kind=array] .tp-group { padding:8px }
  .mt-work .tp-panel[data-kind=switch] .ts-ports { gap:5px }
  .mt-work .tp-panel .ts-ports button { gap:4px; padding-block:7px }
}
@container tp-face (max-height:580px) {
  .tp-panel .tp-head { padding-block:5px; min-height:45px }
  .tp-panel .tp-body { padding-block:9px }
  .tp-panel .tp-bar { margin-bottom:9px }
  .mt-work .tp-panel .ts-ports { margin-top:7px }
  .mt-work .tp-panel .ts-ports button { gap:4px; padding-block:6px; min-height:81px }
  .mt-work .tp-panel[data-kind=switch] .ts-ports button { min-height:64px; gap:3px; padding-block:5px }
  .tp-panel .tp-map { margin-top:12px }
  .tp-panel .tp-table :is(td,th) { padding:6px 9px }
  .tp-panel[data-kind=array] .tp-group[data-empty=true] { min-height:42px }
}
@container tp-face (max-width:800px) {
  .tp-panel[data-kind=array] .tp-groups { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .mt-work .tp-panel[data-kind=switch] .ts-ports { grid-template-columns:repeat(8,minmax(0,1fr)) }
}
@container tp-face (max-width:625px) {
  .tp-panel .tp-head .ts-seg { order:1 }
  .mt-work .tp-panel[data-kind=switch] .ts-ports { grid-template-columns:repeat(6,minmax(0,1fr)) }
  .tp-panel .tp-head .mt-device-image { width:75px; height:32px }
}
@container tp-face (max-width:545px) {
  .tp-panel[data-kind=array] .tp-groups { grid-template-columns:minmax(0,1fr) }
}
@container tp-face (max-width:410px) {
  .mt-work .tp-panel[data-kind=switch] .ts-ports { grid-template-columns:repeat(auto-fill,minmax(min(100%,62px),1fr)) }
}
@container mt-editor (max-width:1190px) {
  .mt-work .tp-panel { margin:0 10px 10px; gap:9px }
}
@container mt-editor (max-width:760px) {
  .mt-work .tp-panel { flex-direction:column; overflow:auto; margin-inline:9px }
  .mt-work .tp-panel .tp-face { flex:1 0 350px }
  .mt-work .tp-panel .ts-dock { flex:0 0 320px }
}
`
