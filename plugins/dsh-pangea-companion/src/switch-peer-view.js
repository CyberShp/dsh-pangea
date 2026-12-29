import { probeInventory, createProbeInventory } from './probe-inventory.js'
import { probeDiagnostics } from './probe-diagnostics.js'
import { createDiscoveryGraph } from './discovery-graph.js'
import { graphCss } from './discovery-graph-style.js'
import { endpointLabel, slotNames } from './manual-slots.js'
import { socketKey, wireIndex } from './manual-wiring.js'

const labels = { matched: '已识别', candidate: '待确认', conflict: '有冲突', unresolved: '无法定位', ready: '待探测', existing: '已有接线' }
const css = `
  .mt-work .mt-editor { position:relative }
  .mt-work .sp-shade { display:grid; position:absolute; inset:0; z-index:7; background:#172c3d35; place-items:center; padding:16px; grid-template-rows:minmax(0,1fr); grid-template-columns:minmax(0,1fr) }
  .mt-work .sp-pane { display:flex; flex-direction:column; max-height:100%; width:min(820px,100%); background:white; border-radius:14px; box-shadow:0 16px 55px #1428382c; overflow:auto; color:#21394d; font-size:13px; line-height:1.55 }
  .sp-pane .sp-title,.sp-pane .sp-footer { display:flex; flex-wrap:wrap; align-items:center; gap:10px; padding:15px 20px; justify-content:space-between }
  .mt-work .sp-pane .ep-list { max-height:clamp(82px,calc(100vh - 580px),215px) }
  .sp-pane .sp-footer { position:sticky; bottom:0 }
  .sp-pane .sp-tabs { display:flex; flex-wrap:wrap; gap:6px; align-items:center; padding:8px 16px; border-bottom:1px solid var(--pangea-line,#dce2ed) }
  .sp-pane .sp-tabs button { border:0; min-height:30px; padding:4px 10px; color:#536779; background:transparent }
  .sp-pane .sp-tabs button[aria-pressed=true] { background:var(--pangea-blue-soft,#e9f2ff); color:var(--pangea-link,#075fd4); font-weight:600 }
  .sp-pane .sp-tabs small { margin:0 0 0 auto }
  .sp-pane .sp-scope { flex:none; padding:10px 18px; border-block:1px solid #dce8ec; background:#f3f9fa }
  .sp-pane .sp-discover,.sp-pane .sp-scope-list { display:flex; align-items:center; gap:8px 16px; flex-wrap:wrap }
  .sp-pane .sp-discover button { margin-left:auto }
  .sp-pane .sp-scope label { display:inline-flex; align-items:center; gap:6px; cursor:pointer; overflow-wrap:anywhere }
  .sp-pane .sp-scope-list { padding-block:6px; max-height:98px; overflow:auto }
  .sp-pane .sp-scope-list label { padding:4px 8px; border:1px solid #dce8ec; border-radius:6px; background:white }
  .sp-pane .sp-scope-list label:has(:checked) { background:var(--pangea-blue-soft,#e9f2ff); border-color:#9cbceb }
  .sp-pane .sp-scope label:has(:disabled) { color:#728292; cursor:default }
  .sp-pane .sp-scope input[type=checkbox],.sp-pane .sp-row input[type=checkbox] { appearance:auto; width:15px; height:15px; flex:none; min-height:0; padding:0; margin:0; accent-color:var(--pangea-blue,#0868ee) }
  .sp-pane .sp-items .sp-row[data-state=unresolved] em { color:#905318; background:#fff0da }
  .sp-pane .sp-title b { font-size:17px }
  .sp-pane small { display:block; font-size:12px; color:#5c7186; margin-top:3px; overflow-wrap:anywhere }
  .sp-pane .sp-tip { padding:10px 20px; background:#eef5f9; color:#405d73; border-block:1px solid #deeaef }
  .sp-pane .sp-items { overflow:auto; overscroll-behavior:contain; min-height:64px }
  .sp-pane .sp-probe { flex:none; display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:10px 18px; background:#f4f9fa; border-top:1px solid #dce9ec; color:#385a69 }
  .sp-pane .sp-probe span { flex:1 1 180px }
  .sp-pane .sp-probe button { color:var(--pangea-link,#075fd4); border-color:#9cbceb; font-weight:550 }
  .sp-pane .sp-msg { padding:8px 18px; background:#fff7e6; color:#804906; overflow-wrap:anywhere; max-height:20vh; flex-shrink:0; overflow:auto }
  .sp-pane .sp-inventory { overflow:auto; min-height:84px; max-height:clamp(108px,22vh,245px); background:#f6f9fa; padding:8px 16px; border-top:1px solid var(--pangea-line,#dce2ed); flex-shrink:0 }
  .sp-pane .sp-inventory-head { display:flex; align-items:center; flex-wrap:wrap; gap:6px; justify-content:space-between }
  .sp-pane .sp-inventory input { min-width:155px; max-width:100%; font:inherit; padding:5px 8px; border:1px solid #ccdae3; border-radius:6px }
  .sp-pane .sp-device { padding:5px 0; position:relative; overflow-wrap:anywhere }
  .sp-pane .sp-device summary { padding:5px 88px 5px 0; cursor:pointer }
  .sp-pane .sp-device button { position:absolute; top:5px; right:0; background:transparent; color:var(--pangea-link,#075fd4); border:none; font-size:12px }
  .sp-pane .sp-port-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr)); gap:5px }
  .sp-pane .sp-port { padding:5px 8px; border:1px solid #dce5ec; border-left:3px solid #b3c0cb; border-radius:5px; background:white; font-size:12px }
  .sp-pane .sp-port[data-link=up] { border-left-color:#159470 }
  .sp-pane .sp-port[data-link=down] { border-left-color:#535f68 }
  .sp-pane .sp-diagnostic { max-height:95px; margin:0 16px; overflow:auto }
  .sp-pane .sp-method { display:flex; flex-wrap:wrap; align-items:center; gap:6px 14px; color:#254359 }
  .sp-pane .sp-method label { display:inline-flex; align-items:center; gap:5px; cursor:pointer }
  .sp-pane .sp-method input[type=radio] { appearance:auto; width:15px; height:15px; min-height:0; margin:0; padding:0; accent-color:var(--pangea-blue,#0868ee) }
  .sp-pane .sp-method label:has(:checked),.sp-pane .sp-clean { color:#106b59; font-weight:600 }
  .sp-pane .sp-row[data-state=checking] em { color:var(--pangea-link,#075fd4); background:var(--pangea-blue-soft,#e9f2ff) }
  .sp-pane[data-mixed=true] { --sp-badge:126px }
  .sp-pane .sp-row { display:grid; align-items:center; grid-template-columns:20px minmax(135px,.88fr) 22px minmax(130px,1.25fr) var(--sp-badge,68px); gap:10px; padding:12px 20px; border-bottom:1px solid #e9eef2; overflow-wrap:anywhere }
  .sp-pane .sp-row:has(:checked) { background:#f4f8ff }
  .sp-pane .sp-row:has(:enabled) { cursor:pointer }
  .sp-pane .sp-row:has(:enabled):hover { background:var(--pangea-blue-soft,#e9f2ff) }
  .sp-pane .sp-row input { accent-color:var(--pangea-blue,#0868ee); width:16px; height:16px; margin:0 }
  .sp-pane .sp-row em { font-style:normal; color:#52657a; background:#edf2f6; padding:3px 0; text-align:center; border-radius:6px; font-weight:550; font-size:12px }
  .sp-pane [data-state=ready] em { color:#406682; background:#edf4fa }
  .sp-pane [data-state=matched] em { color:#056a56; background:#d8f3eb }
  .sp-pane [data-state=candidate] em { color:#895000; background:#fff2cf }
  .sp-pane [data-state=conflict] em { color:#ad3029; background:#ffebe7 }
  .sp-pane .sp-footer { border-top:1px solid var(--pangea-line,#dce2ed); background:#fff; gap:8px }
  .sp-pane .sp-empty { padding:22px 20px; color:#566f85 }
  .sp-pane .sp-footer span { margin-right:auto; color:#455a71 }
  @container mt-editor (max-width:590px) {
    .mt-work .sp-shade { padding:6px }
    .sp-pane[data-mixed=true] { --sp-badge:82px }
    .sp-pane .sp-row { grid-template-columns:18px minmax(0,1fr) var(--sp-badge,65px); padding:10px 12px; gap:3px 8px }
    .sp-row .sp-remote { grid-column:2/-1; grid-row:2 }
    .sp-row .sp-arrow { display:none }
    .sp-pane .sp-title,.sp-pane .sp-footer,.sp-pane .sp-tip { padding:10px 12px }
    .sp-pane .sp-title small { max-width:205px }
    .sp-pane .sp-probe { padding:8px 12px }
    .sp-pane .sp-footer button { padding-inline:10px }
  }
`

export function selectedWires(rows, selected, links) {
  const used = wireIndex(links)
  const added = []
  for (const { a, b, status } of rows) {
    if (!b || !['matched', 'candidate'].includes(status) || !selected.has(socketKey(a))) continue
    if (used.has(socketKey(a)) || used.has(socketKey(b))) continue
    used.set(socketKey(a), 1)
    used.set(socketKey(b), 1)
    added.push({ a, b })
  }
  return added
}

// A UI selection authorizes a specific observed interface, never an ID
// reused on a different adapter, controller, or protection policy.
function permissionScope(devices, revision, policy) {
  return JSON.stringify([revision, devices.map(d => {
    const scan = d.hostDiscovery || d.discovery || d.switchDiscovery
    const profiles = (scan?.profiles || [scan?.profile]).map(p => [p?.id, p?.ip, p?.controller])
    return [d.id, d.kind, d.address, d.connectionIds, profiles, scan?.controllers, scan?.failedAt, d.ports.map(p => {
      const obs = p.hostObserved || p.observed || p.switchObserved
      const access = policy?.[socketKey({ deviceId: d.id, portId: p.id })]
      return [p.id, p.link, obs?.name, obs?.bdf, obs?.currentMac, obs?.permanentMac, obs?.slotPort, obs?.portId,
        obs?.mac, obs?.nic, obs?.kind, obs?.bond, obs?.lacp, obs?.link, obs?.linkStatus,
        obs?.collectedAt === scan?.collectedAt, access?.revision, access?.allowed, access?.preselected]
    })]
  })])
}

export function createPeerReview(React) {
  const h = React.createElement
  const Graph = createDiscoveryGraph(React)
  const Inventory = createProbeInventory(React)
  return function PeerReview({ log, devices, rows, links, onClose, onApply, onProbe, probe, onRefresh, busy, dirty, progressView, targetPort, mixed, onDiscover, revision, desktopVersion, onLocate, probePolicy }) {
    const [targets, setTargets] = React.useState(null)
    const [progress, setProgress] = React.useState('')
    const [method, setMethod] = React.useState('tcpdump')
    const [graph, setGraph] = React.useState(!!mixed)
    const [passiveOnly, setPassiveOnly] = React.useState(false)
    const [permitted, setPermitted] = React.useState(null)
    const [filter, setFilter] = React.useState('all')
    const capture = method === 'tcpdump'
    const operation = React.useRef(null)
    React.useEffect(() => () => operation.current?.abort(), [])
    const confirmed = () => new Set(rows.filter(r => r.status === 'matched' && !r.incomplete && r.confirmed !== false).map(r => socketKey(r.a)))
    const [chosen, setChosen] = React.useState(confirmed)
    const added = selectedWires(rows, chosen, links)
    const direct = !devices.some(d => d.kind === 'switch')
    const decisions = React.useMemo(() => probeInventory(devices, rows, links, mixed, probePolicy), [devices, rows, links, mixed, probePolicy])
    const activeProbe = direct || mixed
    const senders = activeProbe ? decisions.filter(d => d.canSend) : []
    const eligible = senders.map(d => d.row)
    const sendable = new Set(senders.map(d => d.key))
    const scope = permissionScope(devices, revision, probePolicy)
    const allowed = permitted || new Set(senders.filter(d => d.preselected).map(d => d.key))
    const approved = senders.filter(d => allowed.has(d.key))
    const onlyNeighbors = passiveOnly || !approved.length
    const receivers = decisions.filter(d => d.canListen)
    const mapped = receivers.length > 0
    const disabledReason = dirty ? '请先保存设备修改' : !eligible.length ? '没有可发包的主机口，请查看逐口原因'
      : !mapped ? '没有可监听的阵列口，请核对网卡映射和所属控制器。' : ''
    const selectedPorts = senders.filter(d => targets?.has(d.key)).map(d => d.a)
    const blocked = !!disabledReason || !onProbe || !selectedPorts.length
    React.useLayoutEffect(() => {
      setPermitted(null)
      setTargets(null)
      setMethod('tcpdump')
    }, [scope])
    const [copied, setCopied] = React.useState('')
    async function copyDiagnosis() {
      const text = probeDiagnostics({ devices, rows, links, revision, mixed: !!mixed, log, desktopVersion,
        mapped, eligible, decisions: decisions.filter(d => d.a) })
      try {
        await globalThis.navigator.clipboard.writeText(text)
        setCopied('已复制脱敏诊断')
      } catch { setCopied(text) }
    }
    const when = devices.flatMap(d => {
      const scan = d.switchDiscovery || d.hostDiscovery || d.discovery
      if (!scan) return []
      return [d.name + ' · ' + (scan.failedAt ? '刷新失败' :
        new Date(scan.collectedAt).toLocaleString('zh-CN', { hour12: false }))]
    }).join('　')
    const byId = new Map(devices.map(d => [d.id, d]))
    const slots = new Map(devices.map(d => [d.id, slotNames(d)]))
    const route = r => !r.b || !['matched', 'candidate', 'existing'].includes(r.status) ? 'pending'
      : byId.get(r.a.deviceId)?.kind === 'switch' ? 'switch' : 'direct'
    const pending = r => route(r) === 'pending' || r.status === 'candidate' || r.confirmed === false
    const selectedKeys = new Set(added.map(row => socketKey(row.a)))
    function group(key) {
      if (key === 'all') return rows
      if (key === 'selected') return rows.filter(r => selectedKeys.has(socketKey(r.a)))
      return rows.filter(r => key === 'pending' ? pending(r) : route(r) === key)
    }
    // Show evidence that needs review ahead of already registered wires.
    const priority = r => pending(r) ? 0 : r.status === 'existing' ? 2 : 1
    const visible = mixed ? [...group(filter)].sort((a, b) => priority(a) - priority(b)) : rows
    // A refreshed inventory invalidates old choices. Keep the dialog mounted
    // so an open event log follows discovery across the save and probe phases.
    React.useLayoutEffect(() => {
      setChosen(confirmed())
      setFilter('all')
    }, [mixed, scope, probe?.automatic])
    function name(end) {
      if (!end) return '未确定对端'
      const d = byId.get(end.deviceId)
      const port = d.ports.find(p => p.id === end.portId)
      return d.name + ' · ' + endpointLabel(port, slots.get(d.id).get(port.id))
    }
    function toggle(row) {
      const key = socketKey(row.a)
      const next = new Set(targets || chosen)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      if (targets) setTargets(next)
      else setChosen(next)
    }
    async function start() {
      if (operation.current || busy || blocked) return
      const ctl = new AbortController()
      operation.current = ctl
      try {
        if (mixed) { setGraph(true); setFilter('all') }
        const result = await onProbe(selectedPorts, ctl, setProgress, method)
        if (!result || ctl.signal.aborted) return
        const keys = new Set(chosen)
        for (const r of result) {
          const key = socketKey(r.a)
          if (r.status === 'conflict' || r.incomplete || r.confirmed === false || (targets.has(key) && r.status !== 'matched')) keys.delete(key)
          else if (targets.has(key) && r.status === 'matched') keys.add(key)
        }
        setChosen(keys)
        setFilter('all')
        setTargets(null)
      } finally {
        if (ctl.signal.aborted) setTargets(null)
        operation.current = null
        setProgress('')
      }
    }
    const warning = probe?.receipt
      ? progressView ? '' : probe.receipt.message
      : probe?.warning
    const display = row => row.status === 'conflict' ? 'conflict'
      : row.b && (row.confirmed === false || row.incomplete) ? 'candidate'
      : row.status === 'existing' && (row.directInferred || row.source === 'tcpdump') ? 'matched'
      : mapped && row.status === 'unresolved' && sendable.has(socketKey(row.a)) && !row.attempted ? 'ready' : row.status
    const rowLabel = row => {
      if (mixed && display(row) === 'candidate') return route(row) === 'direct' ? '直连候选' : '交换机候选'
      if (row.directInferred && display(row) === 'matched') return '已识别（推定直连）'
      if (row.status === 'existing' && (mixed || display(row) === 'matched')) return '已核对'
      if (mixed && display(row) === 'unresolved') return '待核对'
      return labels[display(row)]
    }
    const stats = Object.keys(labels).map(k => {
      const count = rows.filter(r => display(r) === k).length
      return count ? labels[k] + ' ' + count : ''
    }).filter(Boolean).join('　')
    const empty = filter === 'selected' ? '暂未选择接线，候选项需核对后手动勾选。'
      : rows.length ? '此分组暂无接线' : '暂无可识别的物理口，请绑定设备连接并采集。'
    const plot = activeProbe && (targets ? !!progress && mixed : graph)
    const close = () => {
      if (busy) return
      if (targets) setTargets(null)
      else onClose()
    }
    const btn = (title, onClick, props = {}) => h('button', { type: 'button', onClick, disabled: busy, ...props }, title)
    function choosePorts() {
      setTargets(new Set(senders.filter(d => targetPort ? d.key === targetPort : !passiveOnly && allowed.has(d.key)).map(d => d.key)))
    }
    function automaticDiscovery() {
      if (busy || dirty || !onDiscover) return
      setFilter('all')
      onDiscover({ ports: onlyNeighbors ? [] : approved.map(d => d.a), passiveOnly: onlyNeighbors })
    }
    function togglePermission(key) {
      const next = new Set(allowed)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      setPermitted(next)
    }
    const markerNotice = mixed ? '每个允许的主机口发送广播和最近桥组播标记各 3 帧。' : '每个允许的直连主机口发送 3 帧标记。'
    const captureNotice = '向参与的阵列控制器临时上传 tcpdump，只监听本轮标记，不保存报文，结束后删除工具。'
    function discoveryOptions() {
      return h('section', { className: 'sp-scope', 'aria-label': '本轮探测范围' },
        h('div', { className: 'sp-discover' },
          h('b', null, '本轮测试口 · ', passiveOnly ? 0 : approved.length, ' / ', senders.length),
          h('label', null, h('input', { type: 'checkbox', 'data-testid': 'discover-all', disabled: busy || passiveOnly || !senders.length,
            checked: !passiveOnly && !!senders.length && approved.length === senders.length,
            onChange: e => setPermitted(e.target.checked ? new Set(sendable) : new Set()) }), '全选可测试口'),
          h('label', null, h('input', { type: 'checkbox', 'data-testid': 'discover-passive', checked: passiveOnly,
            disabled: busy, onChange: e => setPassiveOnly(e.target.checked) }), '仅查邻居'),
          btn('开始自动发现', automaticDiscovery, { className: 'mt-primary', 'data-testid': 'discover-start', disabled: busy || dirty || !onDiscover })),
        !!senders.length && !passiveOnly && h('div', { className: 'sp-scope-list' }, senders.map(({ a, key, preselected }) =>
          h('label', { key }, h('input', { type: 'checkbox', checked: allowed.has(key), disabled: busy, 'data-testid': 'discover-port',
            'data-device-id': a.deviceId, 'data-port-id': a.portId, 'aria-label': '允许探测 ' + name(a), onChange: () => togglePermission(key) }),
          name(a), preselected && '（默认勾选）'))),
        h('small', null, !onDiscover ? '请先绑定并采集设备。' :
          onlyNeighbors ? '本轮只刷新设备并核对邻居，不上传工具、不发包。' : '刷新并核对邻居后，仅探测仍未定位的勾选口。'),
        !passiveOnly && h('small', null, '启用主动探测时，', markerNotice, captureNotice))
    }
    return h('div', { className: 'sp-shade', onClick: e => { if (e.target === e.currentTarget) close() },
      onKeyDown: e => { if (e.key === 'Escape') close() } },
      h('style', null, css + (activeProbe ? graphCss : '')),
      h('section', { className: 'sp-pane', 'data-mixed': !!mixed, role: 'dialog', 'aria-label': '识别接线' },
        h('div', { className: 'sp-title' }, h('div', { style: { flex: '1 1 180px' } },
          h('b', null, targets ? '逐口探测' : mixed ? '混合组网 · 自动发现' : direct ? '主机与阵列直连' : '识别接线'),
          h('small', { title: when }, mixed ? '监听完整、双标记唯一命中且两端 MAC 与交换机核对通过时，预选推定直连。' :
            when || (direct ? '请先采集主机网卡' : '手动交换机 · 按设备名和端口名核对'))),
          !targets && onRefresh && btn('刷新设备', onRefresh, { disabled: busy || dirty, title: '只刷新已绑定的设备，不上传工具、不发送标记帧' })),
        !targets && activeProbe && discoveryOptions(),
        targets ? h('div', { className: 'sp-tip' },
          direct && h('div', { className: 'sp-method', role: 'radiogroup', 'aria-label': '探测方式' },
            h('b', null, '仅勾选与阵列直连的主机口'),
            [['tcpdump', '标记帧 · tcpdump'], ['counter', '收发计数']].map(([value, label]) =>
              h('label', { key: value }, h('input', { type: 'radio', name: 'direct-probe-method', value,
                disabled: busy, checked: method === value, onChange: () => setMethod(value) }), label))),
          h('small', null, capture ? markerNotice + captureNotice : '逐口发送 7 帧、13 帧二层广播，核对两端计数。不上传工具，不抓包。'),
          disabledReason && h('strong', null, disabledReason))
          : !mixed && h('div', { className: 'sp-tip' }, stats || '未匹配到对端',
            probe?.cleaned && h('span', { className: 'sp-clean', role: 'status' }, ' · 本轮临时工具已清理'),
            h('small', null, direct
              ? '优先核对 LLDP 和 Bond4 成员。仅预选已识别的接线，邻居 MAC 只作线索。'
              : '对照交换机邻居与主机已有的 LLDP 缓存。仅预选唯一匹配项，动态 MAC 需核对。原有接线保持不变。')),
        progressView,
        warning && h('div', { className: 'sp-msg', role: probe?.receipt?.cleanup === 'verified' ? 'status' : 'alert' }, warning),
        activeProbe && !targets && h('div', { className: 'sp-tabs', 'aria-label': '接线分组' },
          mixed && [['all', '全部'], ['direct', '直连方向'], ['switch', '交换机口'], ['pending', '待核对'], ['selected', '已选']].map(([key, title]) =>
            btn(title + ' ' + group(key).length, () => setFilter(key),
              { key, 'aria-pressed': filter === key })),
          h('div', { className: 'sp-view' },
            btn('接线图', () => setGraph(true), { 'aria-pressed': graph, disabled: false }),
            btn('明细表', () => setGraph(false), { 'aria-pressed': !graph, disabled: false }))),
        plot ? h(Graph, { key: filter, devices, rows: visible, log, busy, display, rowLabel, name, toggle, selected: selectedKeys, empty }) :
        h('div', { className: 'sp-items', key: targets ? 'targets' : filter },
          (targets ? eligible : visible).map(row => {
            const { a, b, reason, status, evidence } = row
            const key = socketKey(a)
            const can = targets || (b && ['matched', 'candidate'].includes(status))
            return h('label', { key, className: 'sp-row', 'data-state': targets ? 'checking' : display(row) },
              can ? h('input', { type: 'checkbox', disabled: busy, checked: (targets || chosen).has(key),
                'aria-label': targets ? '探测 ' + name(a) : name(a) + ' 接至 ' + name(b), onChange: () => toggle(row) }) : h('span'),
              h('span', null, h('b', null, name(a)), h('small', null, evidence)),
              h('span', { className: 'sp-arrow' }, targets ? '→' : '↔'),
              h('span', { className: 'sp-remote' }, h('b', null, targets ? '阵列在线物理口' : name(b)),
                h('small', null, targets ? (mixed ? '两组标记与交换机前后记录须一致' : capture ? '须由唯一物理口收到标记帧' : '两轮收发计数须唯一吻合') : reason)),
              h('em', null, targets ? targets.has(key) ? '已选' : '跳过' : rowLabel(row)))
          }), !targets && !visible.length && h('div', { className: 'sp-empty' },
          mixed ? empty : direct ? '未采到可核对的主机物理口。请采集主机和阵列，或闪灯定位后手动接线。'
            : '没有能定位到物理口的邻居记录或动态 MAC。可在设备管理补录物理口标识，也可直接手动接线。')),
        h(Inventory, { devices, decisions, onLocate, disabled: busy }),
        activeProbe && h('div', { className: 'sp-probe' },
          h('span', null, eligible.length + ' 个可探测主机口 · ' + receivers.length + ' 个可监听口',
            !targets && disabledReason && h('small', null, disabledReason)),
          btn('复制脱敏诊断', copyDiagnosis, { disabled: false }),
          !targets && btn('逐口探测', choosePorts, { disabled: !!busy, title: disabledReason || '选择需要复核的物理口' })),
        copied && h('div', { className: 'sp-diagnostic', role: 'status' }, copied === '已复制脱敏诊断' ? copied :
          h('textarea', { 'aria-label': '脱敏诊断文本', readOnly: true, value: copied, onFocus: e => e.target.select() })),
        targets ? h('div', { className: 'sp-footer' },
          h('span', { role: 'status' }, progress || '已选 ' + selectedPorts.length + ' 个口'),
          progress ? btn('停止探测', () => operation.current?.abort(), { disabled: false })
            : [btn('返回', close, { key: 'back' }), btn('开始探测', start, { key: 'start', className: 'mt-primary', disabled: busy || blocked })])
          : h('div', { className: 'sp-footer' }, h('span', null, busy ? '正在刷新…' :
            (mixed ? '全部分组共选 ' : '已选 ') + added.length + ' 条'),
          btn('关闭', close), btn('加入组网草稿', () => onApply(added), { className: 'mt-primary', disabled: busy || !added.length }))))
  }
}
