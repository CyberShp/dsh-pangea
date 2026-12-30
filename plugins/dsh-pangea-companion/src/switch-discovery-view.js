import { waitMark } from './verification-motion.js'
import { endpointLabel, slotNames } from './manual-slots.js'
import { physicalMac } from './switch-discovery.js'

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
  .sw-pane .sw-lookup { display:flex; flex-wrap:wrap; gap:8px; align-items:center }
  .sw-pane .sw-lookup input { flex:1 1 210px; min-width:0 }
  .sw-pane .sw-answer { padding:10px 14px; border-radius:10px; background:#eff6ff; overflow-wrap:anywhere; max-height:164px; overflow:auto }
  .sw-pane .sw-facts { grid-column:1/-1; color:#526882; min-width:0; font-size:13px }
  .sw-pane .sw-facts summary { padding:2px 0; color:#275c92 }
  .sw-pane .sw-values { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr)); gap:8px 18px; margin:8px 0 2px; background:#f6f9fc; border-radius:10px; padding:12px }
  .sw-pane .sw-values dt { font-size:12px; color:#62748c }
  .sw-pane .sw-values dd { margin:2px 0 0; font-variant-numeric:tabular-nums; color:#132e4d; overflow-wrap:anywhere }
  .sw-pane .sw-values [data-error=true] { color:#ae322d; font-weight:600 }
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


export function createSwitchPreview(React, request) {
  const h = React.createElement
  function facts({trunk, trunkState, trunkMacs, lacp, vlan, stats = {}}) {
    const speed = stats.speedMbps
    const summary = [
      trunk && [trunk, trunkState].filter(Boolean).join(' '),
      vlan && vlan.type + ' · PVID ' + vlan.pvid,
      speed != null && (speed >= 1000 ? speed / 1000 + ' Gbit/s' : speed + ' Mbit/s'),
      stats.crc != null && 'CRC ' + stats.crc,
    ].filter(Boolean)
    const items = [
      ['聚合组', trunk], ['成员状态', trunkState],
      ['本端 LACP 系统 / 端口', lacp && lacp.actorSystem + ' / ' + lacp.actorPort],
      ['对端 LACP 系统 / 端口', lacp && lacp.partnerSystem + ' / ' + lacp.partnerPort],
      ['聚合组 MAC（成员共享）', trunkMacs?.join('、')],
      ['链路类型', vlan?.type], ['PVID', vlan?.pvid], ['允许通过的 VLAN', vlan?.allowed],
      ['速率', speed != null ? speed + ' Mbit/s' : null], ['双工', stats.duplex], ['流控', stats.flowControl],
      ['接收字节', stats.rxBytes], ['发送字节', stats.txBytes], ['接收包数', stats.rxPackets], ['发送包数', stats.txPackets],
      ['接收错包', stats.rxErrors, true], ['发送错包', stats.txErrors, true], ['CRC 错误', stats.crc, true],
    ].filter(([,value]) => value != null && value !== '')
    if (!items.length) return null
    return h('details', { className:'sw-facts' },
      h('summary', null, summary.length ? summary.join('　·　') : '查看端口详情'),
      h('dl', { className:'sw-values' }, items.map(([title,value,error]) => h('div', { key:title },
        h('dt', null, title), h('dd', { 'data-error':error && Number(value) > 0 }, value)))))
  }
  return function SwitchPreview({ device, connectionDrafts, online, locked }) {
    const bound = device.switchDiscovery
    const [search, setSearch] = React.useState('')
    const [result, setResult] = React.useState(null)
    const task = React.useRef(null)
    const mac = physicalMac(search)
    React.useEffect(() => () => task.current?.abort(), [])
    async function lookup() {
      if (!online || locked || !mac || task.current || !request) return
      const job = new AbortController()
      task.current = job
      setResult({pending:true})
      try {
        const { id, ip } = bound.profile
        const data = await request('/api/pangea-companion/environments', {
          method:'POST', signal:job.signal, body:JSON.stringify({ action:'lookup_switch_mac', profile:{id,ip}, mac,
            ...(connectionDrafts?.length && {connectionDrafts}) }),
        })
        if (data.mac !== mac || !Array.isArray(data.entries)) throw new Error('交换机返回的 MAC 查询结果不完整。')
        if (!job.signal.aborted) setResult(data)
      } catch (error) {
        if (!job.signal.aborted) setResult({error:error.message || 'MAC 查询失败，请重试。'})
      } finally { if (task.current === job) task.current = null }
    }
    const fresh = p => bound && !bound.failedAt && p.switchObserved?.collectedAt === bound.collectedAt ? p.switchObserved : null
    const entries = device.ports.filter(p => {
      const row = fresh(p)
      const macs = [...(row?.macs || []), ...(row?.trunkMacs || [])]
      if (mac) return [...macs, row?.lacp?.actorSystem, row?.lacp?.partnerSystem, ...(row?.neighbors || []).flatMap(n=>[n.chassisId,n.portId])]
        .some(value=>physicalMac(value)===mac)
      return [p.name, row?.link || 'unknown 未知', ...(row?.neighbors.flatMap(n => [n.systemName, n.portId, n.chassisId]) || []),
        row?.trunk, row?.trunkState, row?.vlan?.type, row?.vlan?.allowed, row?.vlan?.pvid, row?.stats?.speedMbps,
        row?.lacp?.actorSystem, row?.lacp?.partnerSystem, ...macs].join(' ').toLowerCase().includes(search.trim().toLowerCase())
    })
    const slot = p => p?.name.match(/^(.+)\/\d+(?::\d+)?$/)?.[1]
    return h('section', { className: 'md-card md-column sw-pane', 'aria-label': '交换机采集结果' },
      h('div', { className: 'md-row md-between' },
        h('h4', null, '物理端口 · ' + device.ports.length),
        h('small', { className: 'md-muted' }, bound.profile.ip + ' · ' + new Date(bound.collectedAt).toLocaleString('zh-CN', { hour12: false }))),
      bound.local && h('small', { className: 'md-muted' }, ['本机 LLDP', bound.local.systemName, bound.local.chassisId].filter(Boolean).join(' · ')),
      bound.failedAt && h('div', { className: 'md-scan-warn' }, '上次刷新失败，请重新采集。'),
      bound.warnings?.length > 0 && h('div', { className: 'md-scan-warn' }, bound.warnings.join(' ')),
      h('div', {className:'sw-lookup'},
        h('input', { type:'search', placeholder:'筛选端口、VLAN、邻居，或输入完整 MAC', 'aria-label':'筛选交换机端口', value:search,
          onChange:e=>{ task.current?.abort(); task.current = null; setResult(null); setSearch(e.target.value) } }),
        online && request && h('button', { type:'button', className:'md-btn md-light', onClick:lookup,
          disabled:locked || !mac || !!result?.pending, title:'输入完整单播 MAC 地址，查询当前交换机地址表' },
        result?.pending && waitMark(h), result?.pending ? '查询中…' : '在线查 MAC')),
      online && result?.error && h('div', {className:'md-scan-warn', role:'alert'}, result.error),
      online && result?.entries && h('div', {className:'sw-answer', role:'status'},
        h('strong',null,'在线查询 · ' + result.mac),
        !result.entries.length && '　未查到地址表记录',
        result.entries.map((r,i) => h('div',{key:i},r.port + '　VLAN/VSI/BD ' + r.vlan + '　' + r.type +
          (r.aggregate ? '　仅定位到聚合组' : ''))),
        h('div',{className:'md-muted'},'下方为上次采集的端口，查询结果不修改接线。')),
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
            obs.macs.length > 0 && h('details', null, h('summary', null, '动态 MAC · ' + obs.macs.length), obs.macs.map(m => h('small', { key: m }, m))))),
          obs && facts(obs)))
      }), !entries.length && h('span', { className: 'md-muted' }, '没有匹配的端口')))
  }
}

export const switchEditorCss = css
