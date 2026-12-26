import { findDirectPeers, findSwitchPeers } from './switch-peers.js'
import { createPeerReview } from './switch-peer-view.js'
import { scanSwitch } from './switch-discovery.js'
import { deskIcon } from './verification-workspace-ui.js'
import { createManualDevices } from './manual-devices.js'
import { createManualBoard } from './manual-board.js'
import { missingConnections, socketKey, touches } from './manual-wiring.js'
import { createPortLocator, locatorStyle } from './host-locate.js'
import { hasHostPanel, hostProfile } from './host-panel.js'
import { hostPanelStyle } from './host-panel-style.js'
import { topologyCss } from './manual-topology-style.js'
import { portIdentity } from './manual-slots.js'
import { copyNetwork, exportNetwork, inventoryChanges } from './network-review.js'
import { scanHost } from './host-discovery.js'
import { scanDorado } from './dorado-discovery.js'

const api = '/api/pangea-companion/manual-topology'
const empty = { id: '', name: '', deviceIds: [], links: [] }
const kinds = { host: '主机', array: '阵列', switch: '交换机' }

function checkSnapshot(data) {
  if (!Number.isSafeInteger(data?.revision) || !Array.isArray(data.devices) || !Array.isArray(data.networks)) {
    throw new Error('未能读取手动接线数据，请检查工作台版本。')
  }
  return data
}

function probeMatches(rows, hostId, portIds, method) {
  if (!Array.isArray(rows) || rows.length !== portIds.length) return false
  const pending = new Set(portIds)
  for (const row of rows) {
    if (row?.a?.deviceId !== hostId || !pending.delete(row.a.portId)) return false
    // Older versions only returned counter results, without a method tag.
    if ((row.method ?? 'counter') !== method) return false
  }
  return !pending.size
}

export function createManualTopology(React, request) {
  const h = React.createElement
  const icon = (name, size = 16) => deskIcon(h, name, size)
  const Devices = createManualDevices(React, request)
  const PeerReview = createPeerReview(React)
  const Board = createManualBoard(React)
  const useLights = createPortLocator(React, request)
  return function ManualTopology({ pane, setPane, visible }) {
    const lights = useLights(visible)
    const [snapshot, setSnapshot] = React.useState(null)
    const [draft, setDraft] = React.useState(empty)
    const [history, setHistory] = React.useState([])
    const [note, setNote] = React.useState('')
    const [error, setError] = React.useState('')
    const [pending, setPending] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [compared, setCompared] = React.useState(new Map())
    const [fold, setFold] = React.useState(false)
    const [filter, setFilter] = React.useState('')
    const [review, setReview] = React.useState(false)
    const [probeResult, setProbeResult] = React.useState(null)
    const [scanNote, setScanNote] = React.useState('')
    const [addRequest, setAddRequest] = React.useState(0)
    const [deviceDirty, setDeviceDirty] = React.useState(false)
    const [generation, setGeneration] = React.useState(0)
    const inflight = React.useRef(null)
    const { devices = [], networks = [] } = snapshot || {}
    const base = networks.find(n => n.id === draft.id) || empty
    const changed = JSON.stringify(base) !== JSON.stringify(draft)
    const selected = React.useMemo(() => {
      const byId = new Map(devices.map(d => [d.id, d]))
      return draft.deviceIds.map(id => byId.get(id)).filter(Boolean)
    }, [devices, draft.deviceIds])

    function show(network, message = '') {
      setReview(false)
      setProbeResult(null)
      setScanNote('')
      setDraft(network || empty)
      setHistory([])
      setNote(message)
      setPending(null)
      setError('')
    }
    async function load() {
      if (inflight.current) return
      const controller = new AbortController()
      inflight.current = controller
      setError('')
      setBusy(true)
      try {
        const data = checkSnapshot(await request(api, { signal: controller.signal }))
        if (controller.signal.aborted) return
        lights.restore(data)
        setSnapshot(data)
        setGeneration(v => v + 1)
        setCompared(new Map())
        setDeviceDirty(false)
        setAddRequest(0)
        show(data.networks.find(n => n.id === draft.id) || data.networks[0])
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message)
      } finally {
        if (inflight.current === controller) {
          setBusy(false)
          inflight.current = null
        }
      }
    }
    React.useEffect(() => {
      if (visible && !snapshot) void load()
      return () => {
        if (inflight.current instanceof AbortController) {
          inflight.current.abort()
          inflight.current = null
          setScanNote('')
          setBusy(false)
        }
      }
    }, [visible, Boolean(snapshot)])

    async function persist(nextDevices, nextNetworks) {
      if (inflight.current || !snapshot) throw new Error('上次操作还没结束，请稍后再试。')
      inflight.current = 'write'
      setBusy(true)
      setScanNote('')
      setError('')
      try {
        const data = checkSnapshot(await request(api, { method: 'POST', body: JSON.stringify({
          revision: snapshot.revision, devices: nextDevices, networks: nextNetworks,
        }) }))
        setSnapshot(data)
        return data
      } finally {
        inflight.current = null
        setBusy(false)
      }
    }
    function edit(patch, message = '') {
      if (busy) return
      setReview(false)
      setPending(null)
      setError('')
      setNote(message)
      setHistory(previous => [...previous.slice(-39), draft])
      setDraft({ ...draft, ...patch })
    }
    function undo() {
      if (!history.length) return
      setDraft({ ...history[history.length - 1], name: draft.name })
      setHistory(history.slice(0, -1))
      setNote('已撤销上一步')
      setPending(null)
      setError('')
    }
    function confirm(message, action, submit) {
      setError('')
      setPending({ message, action, submit })
    }
    function changeNetwork(next) {
      if (changed) return confirm('放弃当前组网的未保存修改？', '放弃并切换', () => show(next))
      show(next)
    }
    function reload() {
      if (changed || deviceDirty) {
        confirm('重新读取会放弃设备和组网的未保存修改。', '放弃并刷新', load)
      } else void load()
    }
    async function saveDevices(next) {
      const byId = new Map(next.map(d => [d.id, portIdentity(d)]))
      const was = new Map(devices.map(d => [d.id, portIdentity(d)]))
      const same = end => byId.get(end.deviceId)?.get(end.portId) === was.get(end.deviceId)?.get(end.portId)
      const intact = n => n.deviceIds.every(id => byId.has(id)) &&
        n.links.every(({ a, b }) => same(a) && same(b))
      if (![...networks, draft].every(intact)) throw new Error('已有组网或草稿使用此设备或端口，请取消编辑或先移除接线。')
      try {
        const data = await persist(next, networks)
        const previous = new Map(devices.map(d => [d.id, d]))
        const review = new Map()
        for (const d of data.devices) {
          const old = previous.get(d.id)
          const rows = inventoryChanges(old, d)
          if (rows) review.set(d.id, rows)
          else if (compared.has(d.id) && JSON.stringify(d.ports) === JSON.stringify(old?.ports) &&
            JSON.stringify(d.slots) === JSON.stringify(old?.slots)) review.set(d.id, compared.get(d.id))
        }
        setCompared(review)
        setNote('')
        setPending(null)
      } catch (e) {
        setError('设备库未更新，重新读取前请保留需要的修改。')
        throw e
      }
      if (!history.every(intact)) setHistory([])
    }
    // Only refresh devices that were explicitly bound by a previous scan.
    // Save against the same revision and preserve any unsaved wiring draft.
    async function refreshDevices(targets) {
      if (inflight.current || deviceDirty || !targets.length) return
      const controller = new AbortController()
      inflight.current = controller
      setBusy(true)
      setError('')
      const changes = new Map()
      let refreshed = 0
      const notices = []
      try {
        for (const device of targets) {
          setScanNote('正在采集「' + device.name + '」' + (device.kind === 'host' ? '的网卡…' : device.kind === 'switch' ? '的物理口和邻居…' : '的卡件和端口…'))
          try {
            const result = device.kind === 'switch'
              ? await scanSwitch(request, device, device.switchDiscovery.profile, controller.signal)
              : device.kind === 'host'
              ? await scanHost(request, device, device.hostDiscovery.profile, controller.signal)
              : await scanDorado(request, device, device.discovery.profiles, controller.signal)
            changes.set(device.id, result.device)
            refreshed++
            notices.push(...result.warnings.map(w => device.name + ' · ' + w))
            if (result.device.discovery?.unplaced?.length) notices.push(device.name + ' 有待定位的槽位，请在设备管理中查看。')
          } catch (e) {
            if (controller.signal.aborted) return
            // Keep the last inventory and socket IDs for the editor, but never
            // match a failed poll against another device's new observations.
            const field = device.kind === 'switch' ? 'switchDiscovery' : device.kind === 'host' ? 'hostDiscovery' : 'discovery'
            changes.set(device.id, { ...device, ports: device.ports.map(p => ({ ...p, link: 'unknown' })),
              [field]: { ...device[field], failedAt: new Date().toISOString() } })
            notices.push(device.name + ' 未刷新，保留上次结果，暂停接线识别。' + e.message)
          }
          if (controller.signal.aborted) return
        }
        if (changes.size) {
          const next = devices.map(d => changes.get(d.id) || d)
          if (refreshed || targets.some(d => d.kind === 'switch')) {
            inflight.current = null
            await saveDevices(next)
          } else {
            // A failed host/array-only refresh has no new inventory to write.
            // Suppress old matches in this view without advancing its revision.
            setSnapshot({ ...snapshot, devices: next })
            setGeneration(v => v + 1)
          }
        }
        setScanNote(['已刷新 ' + refreshed + ' / ' + targets.length + ' 台设备。', ...notices].join(' '))
      } catch (e) {
        setScanNote('')
        setError(e.message)
      } finally {
        if (inflight.current === controller) inflight.current = null
        if (!controller.signal.aborted) setBusy(false)
      }
    }
    function include(id) {
      if (!draft.deviceIds.includes(id)) edit({ deviceIds: [...draft.deviceIds, id] })
      setPane('networks')
    }
    function toggleDevice(device) {
      const { id, name } = device
      if (!draft.deviceIds.includes(id)) return include(id)
      const keep = draft.links.filter(l => !touches(l, id))
      const count = draft.links.length - keep.length
      const drop = () => edit({ links: keep, deviceIds: draft.deviceIds.filter(k => k !== id) })
      if (count) confirm('移出「' + name + '」会同时移除 ' + count + ' 条接线。', '移出设备', drop)
      else drop()
    }
    async function saveNetwork() {
      const name = draft.name.trim()
      if (!name) return setError('请填写组网名称。')
      if (networks.some(n => n.id !== draft.id && n.name.toLowerCase() === name.toLowerCase())) return setError('组网名称已存在，请换一个名称。')
      const message = missingConnections(selected, draft.links)
      if (message) return setError(message)
      const next = { ...draft, id: draft.id || crypto.randomUUID(), name }
      try {
        const data = await persist(devices, draft.id ? networks.map(n => n.id === draft.id ? next : n) : [next, ...networks])
        const usable = selected.some(device => device.kind === 'host' || device.kind === 'array')
        show(data.networks.find(n => n.id === next.id), '已保存 · ' + name +
          (usable ? '，可在真机核验的「目标真机环境」中选择。' : ''))
      } catch (e) { setError(e.message) }
    }
    async function removeNetwork() {
      try {
        const data = await persist(devices, networks.filter(n => n.id !== draft.id))
        show(data.networks[0], '组网已删除，设备仍在设备库中')
      } catch (e) { setError(e.message) }
    }
    function addDevice() {
      setAddRequest(n => n + 1)
      setPane('devices')
    }
    const btn = (name, onClick, opts = {}) => {
      const { glyph, ...attrs } = opts
      return h('button', { type: 'button', onClick, disabled: busy, ...attrs }, glyph && icon(glyph), name)
    }
    const building = pane === 'networks'
    const bound = selected.filter(d => d.discovery?.profiles?.length || d.hostDiscovery?.profile || d.switchDiscovery?.profile)
    const changes = React.useMemo(() => selected.flatMap(d => compared.get(d.id) || []), [compared, selected])
    const filtered = devices.length <= 5 ? devices : devices.filter(d => [d.name, d.address, d.model, hasHostPanel(d) && hostProfile(d).label, kinds[d.kind]].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
    const copy = () => {
      show(copyNetwork(draft, networks), '已复制设备和接线，保存后生成独立组网。')
    }
    const withSwitch = selected.some(d => d.kind === 'switch') && selected.some(d => d.kind !== 'switch')
    const hasSwitch = bound.some(d => d.kind === 'switch')
    const canReview = withSwitch || (selected.some(d => d.kind === 'host') && selected.some(d => d.kind === 'array'))
    const scope = JSON.stringify([snapshot?.revision, generation, draft.deviceIds])
    const probe = probeResult?.scope === scope ? probeResult : null
    const samples = probe?.samples
    const peers = React.useMemo(() => withSwitch ? findSwitchPeers(selected, draft.links)
      : canReview ? findDirectPeers(selected, draft.links, samples) : [], [selected, draft.links, withSwitch, canReview, samples])
    async function probePorts(ports, controller, progress, method) {
      if (inflight.current || deviceDirty || withSwitch || !ports.length) return
      inflight.current = controller
      setBusy(true)
      const capture = method === 'tcpdump'
      // A failed recheck must not resurrect an earlier match. Keep results
      // for other ports and publish this batch only after every host replies.
      const picked = new Set(ports.map(socketKey))
      const kept = (samples || []).filter(r => !picked.has(socketKey(r.a)))
      const next = [...kept]
      setProbeResult({ scope, samples: kept })
      const stopped = () => setProbeResult({ scope, samples: kept,
        warning: capture ? '已请求停止探测，远端清理待确认。' : '已请求停止探测，未修改接线。' })
      controller.signal.addEventListener('abort', stopped, { once: true })
      try {
        const hosts = selected.filter(d => d.kind === 'host' && ports.some(p => p.deviceId === d.id))
        for (const [i, d] of hosts.entries()) {
          const portIds = ports.filter(p => p.deviceId === d.id).map(p => p.portId)
          progress((hosts.length > 1 ? (i + 1) + '/' + hosts.length + ' · ' : '') + d.name +
            ' · ' + portIds.length + ' 个口' + (capture ? ' · tcpdump 探测与清理中' : ' · 正在核对收发计数'))
          const result = await request('/api/pangea-companion/environments', {
            method: 'POST', signal: controller.signal, body: JSON.stringify({ action: 'probe_direct', method,
              revision: snapshot.revision, deviceIds: draft.deviceIds, hostId: d.id, portIds }),
          })
          if (controller.signal.aborted) return
          if (capture && result?.cleanup !== 'verified') throw new Error('远端清理待确认，未采用本轮结果。')
          if (!probeMatches(result?.measurements, d.id, portIds, method)) {
            throw new Error('返回的主机端口或探测方式不符，未采用本轮结果。' + (capture ? '临时工具已清理。' : ''))
          }
          next.push(...result.measurements)
        }
        const results = findDirectPeers(selected, draft.links, next)
        setProbeResult({ scope, samples: next, cleaned: capture })
        return results
      } catch (e) {
        if (controller.signal.aborted) return
        let warning = e?.message || '未收到探测结果。'
        if (capture && !/临时工具已清理|远端清理待确认|未上传工具/.test(warning)) warning += ' · 远端清理待确认'
        setProbeResult({ scope, samples: kept, warning })
      } finally {
        controller.signal.removeEventListener('abort', stopped)
        if (inflight.current === controller) {
          inflight.current = null
          setBusy(false)
        }
      }
    }
    const suggested = peers.filter(p => p.status === 'matched' || p.status === 'candidate').length
    const scanLabel = hasSwitch ? (bound.length > 1 ? '采集设备' : '采集交换机') : bound.some(d => d.kind === 'host')
      ? bound.some(d => d.kind === 'array') ? '采集主机和阵列' : '采集主机信息'
      : '采集卡件和端口'
    const pool = () => h('aside', { className: 'mt-pool', 'aria-label': '选择组网设备' },
      h('header', null, h('strong', null, '设备库'), h('span', null, '已选 ' + selected.length + ' / ' + devices.length)),
      devices.length > 5 && h('input', { type: 'search', 'aria-label': '筛选组网设备', placeholder: '名称、型号或地址',
        value: filter, onChange: e => setFilter(e.target.value) }),
      h('div', { className: 'mt-members' },
        filtered.map(d => h('label', { key: d.id, 'data-kind': d.kind, 'data-chosen': draft.deviceIds.includes(d.id) },
          h('i', { className: 'mt-symbol' }, icon(d.kind === 'host' ? 'server' : d.kind, 19)),
          h('input', { type: 'checkbox', disabled: busy || !d.ports.length, 'aria-label': d.name, checked: draft.deviceIds.includes(d.id), onChange: () => toggleDevice(d) }),
          h('span', { className: 'mt-meta' }, h('b', { title: d.name }, d.name),
            h('small', null, d.address || kinds[d.kind], ' · ', d.ports.length ? d.ports.length + ' 口' : '待插卡')))),
        !filtered.length && h('p', null, devices.length ? '无匹配设备' : '设备库为空')),
      btn('添加设备', addDevice, { glyph: 'add' }))
    const choose = () => h('div', { className: 'mt-intro' },
      h('svg', { viewBox: '0 0 190 68', width: 190, height: 68, 'aria-hidden': true, fill: 'none', stroke: 'currentColor' },
        [2, 125].map(x => h('g', { key: x, transform: 'translate(' + x + ',24)' },
          h('rect', { width: 62, height: 32, rx: 6, fill: 'white' }),
          [8, 25, 42].map(offset => h('rect', { key: offset, x: offset, y: 11, width: 12, height: 10, rx: 2, fill: '#dcece9' })))),
        h('path', { d: 'M50 40V16Q50 7 60 7H86M140 40V16Q140 7 130 7H104', strokeWidth: 2 }),
        h('path', { d: 'M95 2V12M90 7H100', strokeWidth: 2 })),
      h('h3', null, devices.length < 2 ? '添加设备，开始组网' : selected.length ? '再选一台设备' : '选择要连接的设备'),
      h('p', null, devices.length < 2 ? '至少需要两台设备，可直连主机和阵列，也可接入交换机。' :
        selected.length ? '已选「' + selected[0].name + '」' : '在设备库勾选至少两台设备，然后点选两端的物理口。'),
      devices.length < 2 && btn('去添加设备', addDevice, { className: 'mt-primary' }))

    if (!snapshot && pane === 'direct') return null
    return h('div', { className: 'mt-shell', hidden: pane === 'direct', 'data-testid': 'manual-topology' },
      h('style', null, topologyCss + hostPanelStyle + locatorStyle), lights.banner,
      scanNote && h('div', { className: 'mt-message', role: 'status', style: { color: '#195f52', background: '#eaf6f1' } },
        h('span', null, scanNote), !busy && btn('关闭', () => setScanNote(''))),
      error && h('div', { className: 'mt-message', role: 'alert' }, h('span', null, error), btn('重新读取', reload)),
      pending && h('div', { className: 'mt-message', role: 'alert' }, h('span', null, pending.message),
        btn('取消', () => setPending(null)), btn(pending.action, () => { setPending(null); void pending.submit() }, { className: 'mt-danger' })),
      !snapshot && !error && h('div', { className: 'mt-wait', role: 'status' }, '正在读取设备库…'),
      snapshot && h('div', { hidden: pane !== 'devices', className: 'mt-library' },
        h(Devices, { key: generation, devices, networks, renderLocate: lights.renderLocate, wiringDraft: draft, compared, onSave: saveDevices, busy, onBuild: include, addRequest,
          onDirtyChange: setDeviceDirty, active: visible && pane === 'devices', onDirect: () => setPane('direct'),
          onRefresh: refreshDevices })),
      snapshot && h('div', { hidden: !building, className: 'mt-work', 'data-fold': fold },
        h('div', { className: 'mt-rail' },
          h('div', { className: 'mt-picker' },
            h('select', { 'aria-label': '切换组网', disabled: busy, value: draft.id,
              onChange: e => changeNetwork(networks.find(n => n.id === e.target.value)) },
            !draft.id && h('option', { value: '' }, '新组网'),
            networks.map(n => h('option', { key: n.id, value: n.id }, n.name))),
            btn('新建', () => changeNetwork(), { glyph: 'add', 'aria-label': '新建组网', disabled: busy || !draft.id && !changed })),
          pool()),
        h('div', { className: 'mt-editor' },
          h('div', { className: 'mt-heading' },
            btn(null, () => setFold(!fold), { className: 'mt-fold', glyph: 'panel', 'aria-expanded': !fold,
              'aria-label': fold ? '展开设备库' : '收起设备库', title: fold ? '展开设备库' : '收起设备库' }),
            h('div', { className: 'mt-title' },
              h('label', { title: '编辑组网名称' },
                h('input', { 'aria-label': '组网名称', placeholder: '填写组网名称', maxLength: 96, value: draft.name, disabled: busy,
                  style: { width: Math.max(110, (draft.name || '填写组网名称').replace(/[^\x00-\xff]/g, 'xx').length * 9 + 18) + 'px' },
                  onChange: e => { setError(''); setPending(null); setNote(''); setDraft({ ...draft, name: e.target.value }) } }),
                icon('pen', 14)),
              changed ? h('small', null, '未保存') : draft.id && h('small', { className: 'mt-saved' }, icon('checked', 14), '已保存')),
            h('div', { className: 'mt-actions' },
              bound.length > 0 && btn(scanLabel, () => refreshDevices(bound), {
                glyph: 'refresh', disabled: busy || deviceDirty, title: deviceDirty ? '请先保存或取消正在编辑的设备' : '刷新已绑定的 ' + bound.length + ' 台设备',
              }),
              canReview && btn('识别接线' + (suggested ? ' · ' + suggested : ''), () => setReview(true),
                { 'aria-label': '识别接线', glyph: 'link', className: suggested ? 'mt-detect' : '', title: '查看 LLDP 邻居、MAC 候选和接线冲突' }),
              btn('保存组网', saveNetwork, { glyph: 'save', className: 'mt-primary', disabled: busy || !changed }),
              h('details', { className: 'mt-more',
                onKeyDown: e => { if (e.key === 'Escape') e.currentTarget.open = false },
                onBlur: e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false } },
                h('summary', { 'aria-label': '更多组网操作' }, '更多'),
                h('div', { onClick: e => { e.currentTarget.parentElement.open = false } },
                  draft.id && btn('另存为副本', copy),
                  btn('导出接线图', () => exportNetwork(draft, selected), { disabled: busy || !draft.links.length }),
                  btn('重新读取组网', reload),
                  draft.id && btn('删除', () => confirm('删除「' + base.name + '」和它的接线记录？设备会保留。', '确认删除', removeNetwork),
                    { className: 'mt-danger', 'aria-label': '删除组网' }))))),
          review && visible && building && canReview && h(PeerReview, {
            key: generation + '/' + snapshot.revision, devices: selected, rows: peers, links: draft.links, busy, dirty: deviceDirty,
            onProbe: probePorts, probe, onRefresh: bound.length ? () => refreshDevices(bound) : null, onClose: () => setReview(false),
            onApply: added => edit({ links: [...draft.links, ...added] }, '已添加 ' + added.length + ' 条接线 · 保存组网后生效'),
          }),
          selected.length < 2 ? choose() : h(Board, { key: draft.id, devices: selected, links: draft.links, changes, suggestions: peers,
            note: note || (suggested ? { suggestion: true, message: '发现 ' + suggested + ' 条待核对接线', status: '虚线框标出未录入的端口，点击「识别接线」查看' } : ''),
            renderLocate: (device, port) => lights.renderLocate(device, port, busy),
            onChange: (links, message) => edit({ links }, message), onUndo: undo, canUndo: !!history.length,
            busy, visible: visible && building })),
        selected.length < 2 && history.length > 0 && h('div', { className: 'mt-restore' }, btn('撤销', undo))))
  }
}
