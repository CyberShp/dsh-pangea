import { endpointLabel, slotNames } from './manual-slots.js'

const css = `
  .mt-devices .sw-pane { gap:14px; container:sw / inline-size }
  .sw-pane .sw-head { background:#f2f6fa; color:#526779; border-radius:6px; font-weight:600 }
  .sw-pane .sw-list { overflow:auto; max-height:46vh; min-height:90px }
  .sw-pane .sw-slot { padding:5px 8px; background:#f4f7f9; color:#526779; font-size:12px; font-weight:600 }
  .sw-pane .sw-record { display:grid; grid-template-columns:minmax(90px,1fr) 66px minmax(100px,2fr); gap:8px; align-items:center; border-bottom:1px solid #e6ecf0; padding:10px 3px; font-size:13px; overflow-wrap:anywhere }
  .sw-pane .sw-record small { display:block; font-size:12px; color:#546d82 }
  .sw-pane .sw-record span[data-state=up] { color:#12754f }
  .sw-pane .sw-record span[data-state=down] { color:#ae322d }
  .sw-pane .sw-record summary { cursor:pointer; color:#466378 }
  .sw-pane .sw-record em { font-style:normal; font-weight:600 }
  .mt-devices .sw-peers { margin-top:14px; padding:12px 16px }
  .mt-devices .sw-peers summary { cursor:pointer; font-weight:550; font-size:13px }
  .mt-devices .sw-peers>div { margin-top:11px }
  .mt-devices .sw-peers label { flex:1 1 170px; min-width:0 }
  @container sw (max-width:400px) {
    .sw-pane .sw-record { grid-template-columns:1fr auto }
    .sw-pane .sw-record.sw-head { display:none }
    .sw-pane .sw-record>div { grid-column:1/-1 }
  }
`

// Supplement the permanent MAC or the physical port ID when a device
// does not expose it. These edits never become SSH observations.
export function createPeerEditor(React) {
  const h = React.createElement
  return function PeerEditor({ device, locked, change }) {
    const [id, setId] = React.useState('')
    const slots = slotNames(device)
    const ports = device.ports.filter(p => !p.hostObserved?.wwpn)
    const port = ports.find(p => p.id === id) || ports[0]
    if (!port) return null
    const update = key => e => change({ ports: device.ports.map(p => p === port ? { ...port, [key]: e.target.value } : p) })
    const mac = port.hostObserved?.permanentMac || port.observed?.mac
    const input = (key, label, placeholder) => h('label', { className: 'md-field' }, label, h('input', {
      'aria-label': label, value: port[key] || '', disabled: locked, maxLength: key === 'peerMac' ? 17 : 255, placeholder, onChange: update(key),
    }))
    return h('details', { className: 'md-card sw-peers' },
      h('summary', null, '接线识别 · 补录物理口标识'),
      h('div', { className: 'md-muted' }, '优先使用设备采集结果。缺少标识时可填写该物理口的 MAC 或它对外通告的 LLDP Port ID。'),
      h('div', { className: 'md-row' },
        h('label', { className: 'md-field' }, '物理口', h('select', { value: port.id, 'aria-label': '补录标识的物理口', disabled: locked, onChange: e => setId(e.target.value) },
          ports.map(p => h('option', { key: p.id, value: p.id }, endpointLabel(p, slots.get(p.id)) + (p.peerMac || p.peerPortId ? ' · 已补录' : ''))))),
        input('peerMac', '物理 MAC', mac || '00:11:22:33:44:55'), input('peerPortId', 'LLDP Port ID', '如 ens2f0 或 A.IOM0.P0')),
      mac && h('div', { className: 'md-muted' }, '端口记录中的 MAC　' + mac))
  }
}


export function createSwitchPreview(React) {
  const h = React.createElement
  return function SwitchPreview({ device }) {
    const bound = device.switchDiscovery
    const [search, setSearch] = React.useState('')
    const fresh = p => bound && !bound.failedAt && p.switchObserved?.collectedAt === bound.collectedAt ? p.switchObserved : null
    const entries = device.ports.filter(p => {
      const row = fresh(p)
      return [p.name, row?.link || 'unknown 未知', ...(row?.neighbors.flatMap(n => [n.systemName, n.portId, n.chassisId]) || []),
        ...(row?.macs || [])].join(' ').toLowerCase().includes(search.trim().toLowerCase())
    })
    const slot = p => p?.name.match(/^(.+)\/\d+(?::\d+)?$/)?.[1]
    return h('section', { className: 'md-card md-column sw-pane', 'aria-label': '交换机采集结果' },
      h('div', { className: 'md-row md-between' },
        h('h4', null, '物理端口 · ' + device.ports.length),
        h('small', { className: 'md-muted' }, bound.profile.ip + ' · ' + new Date(bound.collectedAt).toLocaleString('zh-CN', { hour12: false }))),
      bound.local && h('small', { className: 'md-muted' }, ['本机 LLDP', bound.local.systemName, bound.local.chassisId].filter(Boolean).join(' · ')),
      bound.failedAt && h('div', { className: 'md-scan-warn' }, '上次刷新失败，请重新采集。'),
      bound.warnings?.length > 0 && h('div', { className: 'md-scan-warn' }, bound.warnings.join(' ')),
      h('input', { type: 'search', placeholder: '筛选端口、状态、邻居或 MAC', 'aria-label': '筛选交换机端口', value: search, onChange: e => setSearch(e.target.value) }),
      h('div', { className: 'sw-list' },
        h('div', { className: 'sw-record sw-head' }, h('span', null, '交换机端口'), h('span', null, 'PHY'), h('div', null, 'LLDP 邻居 / 动态 MAC')),
        entries.map((p, i) => {
        const obs = fresh(p)
        const link = obs?.link || 'unknown'
        const group = slot(p)
        return h(React.Fragment, { key: p.id },
          group && group !== slot(entries[i - 1]) && h('div', { className: 'sw-slot' }, '槽位 ' + group),
          h('div', { className: 'sw-record' }, h('em', null, p.name, obs?.localPortId && obs.localPortId !== p.name && h('small', null, 'Port ID ' + obs.localPortId)),
          h('span', { 'data-state': link }, link === 'unknown' ? '未知' : link === 'up' ? '● Up' : '– Down'),
          h('div', null, !obs ? '本次未采到' : h(React.Fragment, null,
            obs.neighbors.map((n, i) => h('span', { key: i }, n.systemName || n.chassisId || 'LLDP 邻居', h('small', null, n.portId || n.portDescription || '对端口未知'))),
            !obs.neighbors.length && !obs.macs.length && h('small', null, '未发现邻居'),
            obs.macs.length > 0 && h('details', null, h('summary', null, '动态 MAC · ' + obs.macs.length), obs.macs.map(m => h('small', { key: m }, m)))))))
      }), !entries.length && h('span', { className: 'md-muted' }, '没有匹配的端口')))
  }
}

export const switchEditorCss = css
