import { waitMark } from './verification-motion.js'
import { createEnvironmentProcess, observeOperation, processCss } from './environment-process.js'
import { createTopologyStudio } from './topology-studio.js'
import { studioCss } from './topology-studio-style.js'
import { assessWires, endpointIndex, networkHandoff, withSavedProbes } from './topology-evidence.js'
import { findTopologyPeers, incompleteProbe, isMixedCandidate } from './switch-peers.js'
import { probeInventory } from './probe-inventory.js'
import { createPeerReview } from './switch-peer-view.js'
import { scanSwitch } from './switch-discovery.js'
import { deskIcon } from './verification-workspace-ui.js'
import { createManualDevices } from './manual-devices.js'
import { createManualBoard } from './manual-board.js'
import { withoutNetworkSettings, connectionError, deviceRemovalMessage, missingConnections, planDeviceRemoval, socketKey, touches, wireIndex, sameSocket, wireHistoryKey, wireRecord } from './manual-wiring.js'
import { createPortLocator, locatorStyle } from './host-locate.js'
import { hasHostPanel, hostProfile } from './host-panel.js'
import { hostPanelStyle } from './host-panel-style.js'
import { topologyCss } from './manual-topology-style.js'
import { scanSummary } from './dorado-discovery-view.js'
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

// A refresh may discover more NICs or change a binding. The original
// physical identity and its permission must both survive the refresh.
function unchangedProbeTarget(before, after, old, current) {
  return before?.allowed && after?.allowed && before.revision && before.revision === after.revision &&
    old?.name && old.name === current?.name &&
    ['permanentMac', 'bdf', 'devPort', 'portName'].every(k => old[k] == null || old[k] === current[k])
}

function probeMatches(rows, hostId, portIds, method, mixed) {
  if (!Array.isArray(rows) || rows.length !== portIds.length) return false
  const pending = new Set(portIds)
  for (const row of rows) {
    if (row?.a?.deviceId !== hostId || !pending.delete(row.a.portId)) return false
    // Older versions only returned counter results, without a method tag.
    if ((row.method ?? 'counter') !== method) return false
    if (mixed && (row.b ? !isMixedCandidate(row) : !row.reason || row.directCandidate)) return false
  }
  return !pending.size
}

export function createManualTopology(React, request) {
  const h = React.createElement
  const icon = (name, size = 16) => deskIcon(h, name, size)
  const Studio = createTopologyStudio(React)
  const { useProcess, Process } = createEnvironmentProcess(React, request)
  const PeerReview = createPeerReview(React)
  const Board = createManualBoard(React)
  const useLights = createPortLocator(React, request)
  return function ManualTopology({ pane, setPane, visible, onVerify, locate, deviceLocate }) {
    const process = useProcess()
    const Devices = React.useMemo(() => createManualDevices(React, process.formRequest), [process.formRequest])
    const [editing, setEditing] = React.useState(false)
    const [initialDevice, setInitialDevice] = React.useState('')
    const [targetPort, setTargetPort] = React.useState('')
    const [adding, setAdding] = React.useState(false)
    const lights = useLights(visible)
    const [snapshot, setSnapshot] = React.useState(null)
    const [draft, setDraft] = React.useState(empty)
    const [history, setHistory] = React.useState([])
    const [note, setNote] = React.useState('')
    const [error, setError] = React.useState('')
    const [pending, setPending] = React.useState(null)
    const [requestStage, setBusy] = React.useState('')
    const busy = Boolean(requestStage)
    const [compared, setCompared] = React.useState(new Map())
    const [fold, setFold] = React.useState(false)
    const [filter, setFilter] = React.useState('')
    const [review, setReview] = React.useState(false)
    const [probeResult, setProbeResult] = React.useState(null)
    const [addRequest, setAddRequest] = React.useState(0)
    const [editRequest, setEditRequest] = React.useState(null)
    const [deviceDirty, setDeviceDirty] = React.useState(false)
    const [generation, setGeneration] = React.useState(0)
    const inflight = React.useRef(null)
    const discovery = React.useRef(null)
    const { devices = [], networks = [] } = snapshot || {}
    const hasLocks = Object.keys(snapshot?.locks || {}).length > 0
    const [staleLocks, setStaleLocks] = React.useState(false)
    React.useEffect(() => {
      if (!visible || pane !== 'devices' || !hasLocks) return
      const controller = new AbortController()
      let timer
      const check = async () => {
        try {
          const response = await request('/api/pangea-companion/environments?locks=1', { signal: controller.signal })
          if (!controller.signal.aborted) {
            setStaleLocks(!response.locks)
            if (response.locks) setSnapshot(prev => prev && { ...prev, locks: response.locks })
          }
        } catch {
          // Keep the lock and its action guards until a new receipt arrives.
          if (!controller.signal.aborted) setStaleLocks(true)
        }
        if (!controller.signal.aborted) timer = setTimeout(check, 3000)
      }
      timer = setTimeout(check, 3000)
      return () => { clearTimeout(timer); controller.abort() }
    }, [visible, pane, hasLocks, generation])
    const base = networks.find(n => n.id === draft.id) || empty
    const changed = JSON.stringify(base) !== JSON.stringify(draft)
    const selected = React.useMemo(() => {
      const byId = new Map(devices.map(d => [d.id, d]))
      return draft.deviceIds.map(id => byId.get(id)).filter(Boolean)
    }, [devices, draft.deviceIds])

    function show(network, message = '', deviceId = '') {
      setEditing(false)
      setInitialDevice(deviceId)
      setAdding(false)
      process.dismiss()
      setReview(false)
      setProbeResult(null)
      setDraft(network || empty)
      setHistory([])
      setNote(message)
      setPending(null)
      setError('')
    }
    const destination = React.useRef(null)
    destination.current = locate
    const located = React.useRef(null)
    async function load() {
      if (inflight.current) return
      const controller = new AbortController()
      inflight.current = controller
      setError('')
      setBusy('read')
      try {
        const data = checkSnapshot(await request(api, { signal: controller.signal }))
        if (controller.signal.aborted) return
        lights.restore(data)
        setStaleLocks(false)
        setSnapshot(data)
        setGeneration(v => v + 1)
        setCompared(new Map())
        setDeviceDirty(false)
        setAddRequest(0)
        setEditRequest(null)
        // The handoff may arrive while an initial inventory read is in flight.
        const route = destination.current
        const requested = route && route.request !== located.current
        const wanted = requested ? route.id : draft.id
        show(data.networks.find(n => n.id === wanted) || (requested ? empty : data.networks[0]))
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
        discovery.current?.abort()
        if (inflight.current instanceof AbortController) {
          inflight.current.abort()
          inflight.current = null
          setBusy(false)
        }
      }
    }, [visible, Boolean(snapshot)])

    async function persist(nextDevices, nextNetworks, connectionDrafts) {
      if (inflight.current || !snapshot) throw new Error('上次操作还没结束，请稍后再试。')
      inflight.current = 'write'
      setBusy('save')
      setError('')
      try {
        const data = checkSnapshot(await request(api, { method: 'POST', body: JSON.stringify({
          revision: snapshot.revision, devices: nextDevices, networks: nextNetworks,
          ...(connectionDrafts?.length && { connectionDrafts }),
        }) }))
        setSnapshot(data)
        return data
      } finally {
        inflight.current = null
        setBusy(false)
      }
    }
    // The server reconstructs the approved links from its own preview. Do not
    // post edited devices, secrets or the unsaved wiring draft in this action.
    async function confirmMigration(selections) {
      if (inflight.current || deviceDirty || !snapshot?.migration) return
      inflight.current = 'migration'
      setBusy('migrate')
      setError('')
      try {
        const data = checkSnapshot(await request(api, { method: 'POST', body: JSON.stringify({
          action: 'migrate_device_connections', revision: snapshot.revision, token: snapshot.migration.token, selections,
        }) }))
        setSnapshot(data)
        setProbeResult(null)
      } catch (e) {
        setError(e.message || '确认连接失败，请重新读取后重试。')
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
      const changedMembers = patch.deviceIds && (draft.service_topology || draft.stimulus_playbook)
      setNote(changedMembers ? '成员已变更，草稿已清除原组合的核验设置。可撤销或重新填写。' : message)
      setHistory(previous => [...previous.slice(-39), draft])
      setDraft({ ...(changedMembers ? withoutNetworkSettings(draft) : draft), ...patch })
    }
    function undo() {
      if (!history.length) return
      const previous = history[history.length - 1]
      // A cable edit never owns fields typed after it. A membership edit,
      // however, restores the settings belonging to that device set.
      const sameMembers = previous.deviceIds.length === draft.deviceIds.length &&
        previous.deviceIds.every(id => draft.deviceIds.includes(id))
      setDraft(sameMembers ? { ...draft, links: previous.links } : { ...previous, name: draft.name })
      setHistory(history.slice(0, -1))
      setNote('已撤销上一步')
      setPending(null)
      setError('')
    }
    function confirm(message, action, submit) {
      setError('')
      setPending({ message, action, submit })
    }
    function changeNetwork(next, deviceId) {
      if (changed) return confirm('放弃当前组网的未保存修改？', '放弃并切换', () => show(next, '', deviceId))
      show(next, '', deviceId)
    }
    // A verification points at the saved network ID, never the first or a
    // similarly named diagram. Reuse the existing draft-discard confirmation.
    React.useEffect(() => {
      if (!visible || !snapshot || busy || !locate || located.current === locate.request) return
      located.current = locate.request
      const target = networks.find(n => n.id === locate.id)
      if (!target) {
        if (!changed && !deviceDirty) show(empty)
        setError('该核验引用的组网在当前设备库中找不到，请重新读取后核对。')
        return
      }
      if (target.id !== draft.id) changeNetwork(target)
    }, [visible, snapshot, busy, locate])
    function reload() {
      if (changed || deviceDirty) {
        confirm('重新读取会放弃设备和组网的未保存修改。', '放弃并刷新', load)
      } else void load()
    }
    async function saveDevices(next, connectionDrafts) {
      const was = new Map(devices.map(d => [d.id, portIdentity(d)]))
      const byId = new Map(next.map(d => [d.id, portIdentity(d, was.get(d.id))]))
      const same = end => byId.get(end.deviceId)?.get(end.portId) === was.get(end.deviceId)?.get(end.portId)
      const intact = n => n.deviceIds.every(id => byId.has(id)) &&
        n.links.every(({ a, b }) => same(a) && same(b))
      if (![...networks, draft].every(intact)) throw new Error('已有组网或草稿使用此设备或端口，请取消编辑或先移除接线。')
      try {
        const data = await persist(next, networks, connectionDrafts)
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
        setAdding(false)
        setNote('')
        setPending(null)
        if (!history.every(intact)) setHistory([])
        return data
      } catch (e) {
        setError('设备库未更新，重新读取前请保留需要的修改。')
        throw e
      }
    }
    // Only refresh devices that were explicitly bound by a previous scan.
    // Save against the same revision and preserve any unsaved wiring draft.
    async function refreshDevices(targets, automatic = false) {
      if (inflight.current || deviceDirty || !targets.length) return
      const controller = new AbortController()
      inflight.current = controller
      setBusy('discover')
      setError('')
      const changes = new Map()
      if (automatic) {
        discovery.current = controller
        setProbeResult(null)
      }
      const run = process.begin(automatic ? '自动发现' : '采集设备', targets.length)
      let saved = false, probing = false
      let refreshed = 0
      const notices = []
      try {
        for (const [i, device] of targets.entries()) {
          run.step(i + 1, device.name, device.id)
          try {
            const result = device.kind === 'switch'
              ? await scanSwitch(run.request, device, device.switchDiscovery.profile, controller.signal)
              : device.kind === 'host'
              ? await scanHost(run.request, device, device.hostDiscovery.profile, controller.signal)
              : await scanDorado(run.request, device, device.discovery.profiles, controller.signal)
            changes.set(device.id, result.device)
            refreshed++
            run.append({ stage: 'inventory', message: device.kind === 'array' ? scanSummary(result.device)
              : '已读取 ' + result.device.ports.length + ' 个端口' })
            for (const message of result.warnings) run.append({ stage: 'warning', message })
            notices.push(...result.warnings.map(w => device.name + ' · ' + w))
            if (result.device.discovery?.unplaced?.length) {
              const message = '有待定位的槽位，请在设备管理中查看。'
              notices.push(message)
              run.append({ stage: 'warning', message })
            }
          } catch (e) {
            if (controller.signal.aborted) return
            run.fail(device.name + ' · ' + e.message)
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
          // Persist failedAt even if every endpoint failed. Reloading must
          // never revive an old Link Up or reuse that scan in verification.
          inflight.current = null
          const fresh = await saveDevices(next)
          saved = true
          if (automatic && !controller.signal.aborted) {
            const refreshedById = new Map(fresh.devices.map(d => [d.id, d]))
            const members = draft.deviceIds.map(id => refreshedById.get(id)).filter(Boolean)
            const observed = findTopologyPeers(members)
            const decisions = probeInventory(members, observed, [], mixed, fresh.probePolicy)
            const eligible = decisions.filter(item => item.canSend)
            const receivers = decisions.filter(item => item.canListen)
            const unavailable = members.some(d => d.kind === 'switch' && (!d.switchDiscovery?.profile || d.switchDiscovery.failedAt))
            const identified = observed.filter(row => row.status === 'matched').length
            run.append({ stage: 'classify', device: '', message: '邻居记录定位 ' + identified + ' 条接线，' +
              eligible.length + ' 个可发包口，' + receivers.length + ' 个可监听口' })
            const requested = new Set(automatic.ports.map(socketKey))
            const previous = new Map(selected.filter(d => d.kind === 'host').flatMap(d =>
              d.ports.map(p => [socketKey({ deviceId: d.id, portId: p.id }), p.hostObserved])))
            const unresolved = []
            if (!automatic.passiveOnly) for (const item of decisions) {
              if (!requested.has(item.key)) continue
              const before = snapshot.probePolicy?.[item.key]
              const after = fresh.probePolicy?.[item.key]
              const nic = item.device.ports.find(p => p.id === item.a.portId)?.hostObserved
              const old = previous.get(item.key)
              if (item.canSend && unchangedProbeTarget(before, after, old, nic)) {
                unresolved.push(item.a)
              } else {
                run.append({ stage: 'classify', device: item.device.name, socket: item.key,
                  message: item.label + ' · 未发包 · ' + (item.canSend ? '端口或许可已变化，请重新选择' : item.reason) })
              }
            }
            const skip = automatic.passiveOnly || !requested.size ? '仅查邻居，未发包'
              : unavailable ? '交换机采集不完整，未发包'
              : !receivers.length ? '没有可监听口，请检查控制器和网卡映射，未发包'
              : !unresolved.length ? '所选范围内没有待探测的合格物理口，未发包' : ''
            if (skip) {
              const message = skip + '，未上传工具'
              run.append({ stage: 'classify', device: '', message })
              run.finish('已识别 ' + identified + ' 条 · ' + message)
              return
            }
            probing = true
            return await probePorts(unresolved, controller, () => {}, 'tcpdump', { members, revision: fresh.revision, run })
          }
        }
        run.finish('已刷新 ' + refreshed + ' / ' + targets.length + ' 台设备' + (notices.length ? ' · ' + notices.length + ' 项提示' : ''))
      } catch (e) {
        run.fail(e.message)
        run.finish('设备库未更新')
        setError(e.message)
      } finally {
        if (discovery.current === controller) discovery.current = null
        if (controller.signal.aborted && !probing) run.finish(saved ? '已更新设备，未探测接线' : '已取消采集，本轮未保存', true)
        if (inflight.current === controller) {
          inflight.current = null
          setBusy(false)
        }
      }
    }
    function include(id) {
      setEditing(true)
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
        const preserve = probe?.samples?.length && !probe.warning
        const usable = selected.some(device => device.kind === 'host' || device.kind === 'array')
        show(data.networks.find(n => n.id === next.id), '已保存 · ' + name +
          (usable ? '，可在真机核验的「目标真机环境」中选择。' : ''))
        // Saving only the wiring does not refresh the underlying inventory.
        if (preserve) setProbeResult({ ...probe, saved: true, scope: JSON.stringify([data.revision, generation, next.id, next.deviceIds]) })
      } catch (e) { setError(e.message) }
    }
    async function removeNetwork() {
      try {
        const data = await persist(devices, networks.filter(n => n.id !== draft.id))
        show(data.networks[0], '组网已删除，设备仍在设备库中')
      } catch (e) { setError(e.message) }
    }
    async function deleteDevice(deviceId) {
      const target = devices.find(d => d.id === deviceId)
      if (!target) return
      const plan = planDeviceRemoval(deviceId, devices, networks)
      const data = await persist(plan.nextDevices, plan.nextNetworks)
      setCompared(prev => {
        if (!prev.has(deviceId)) return prev
        const copy = new Map(prev)
        copy.delete(deviceId)
        return copy
      })
      setAdding(false)
      setPending(null)
      setProbeResult(null)
      const keptInStore = draft.id && data.networks.find(n => n.id === draft.id)
      const nextDraftIds = draft.deviceIds.filter(id => id !== deviceId)
      const nextDraftLinks = draft.links.filter(l => !touches(l, deviceId))
      if (draft.id && !keptInStore) {
        if (changed && nextDraftIds.length >= 2) {
          setReview(false)
          setInitialDevice(cur => cur === deviceId ? '' : cur)
          setDraft({ ...withoutNetworkSettings(draft), id: '', deviceIds: nextDraftIds, links: nextDraftLinks })
          setHistory([])
          setNote('已删除设备「' + target.name + '」，原组网已解散，剩余草稿可另存为新组网')
        } else {
          show(data.networks[0] || empty, '已删除设备「' + target.name + '」')
        }
      } else if (draft.deviceIds.includes(deviceId)) {
        if (keptInStore && !changed) {
          show(keptInStore, '已删除设备「' + target.name + '」')
        } else {
          setReview(false)
          setInitialDevice(cur => cur === deviceId ? '' : cur)
          setDraft({ ...withoutNetworkSettings(draft), deviceIds: nextDraftIds, links: nextDraftLinks })
          setHistory([])
          setNote('已删除设备「' + target.name + '」')
        }
      } else {
        if (history.some(item => item.deviceIds.includes(deviceId))) setHistory([])
        if (initialDevice === deviceId) setInitialDevice('')
      }
      return data
    }
    function requestDeleteDevice(device) {
      if (deviceDirty) {
        setError('请先在「设备管理」保存或取消正在编辑的设备。')
        return
      }
      const plan = planDeviceRemoval(device.id, devices, networks)
      confirm(deviceRemovalMessage(device, plan, draft.deviceIds.includes(device.id)), '确认删除', async () => {
        try { await deleteDevice(device.id) } catch (e) { setError(e.message) }
      })
    }
    function editDeviceInLibrary(device) {
      const go = () => {
        setAdding(false)
        setEditRequest(prev => ({ id: device.id, token: (prev?.token || 0) + 1 }))
        setPane('devices')
      }
      if (deviceDirty) confirm('放弃「设备管理」中未保存的设备修改？', '放弃并打开', go)
      else go()
    }
    function addDevice() {
      setAdding(true)
      setAddRequest(n => n + 1)
      setPane('devices')
    }
    const btn = (name, onClick, opts = {}) => {
      const { glyph, ...attrs } = opts
      return h('button', { type: 'button', onClick, disabled: busy, ...attrs }, glyph && icon(glyph), name)
    }
    const overview = !!draft.id && draft.links.length > 0 && !editing
    const building = pane === 'networks'
    const bound = selected.filter(d => d.discovery?.profiles?.length || d.hostDiscovery?.profile || d.switchDiscovery?.profile)
    const changes = React.useMemo(() => selected.flatMap(d => compared.get(d.id) || []), [compared, selected])
    const filtered = devices.length <= 5 ? devices : devices.filter(d => [d.name, d.address, d.model, hasHostPanel(d) && hostProfile(d).label, kinds[d.kind]].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
    const copy = () => {
      show(copyNetwork(draft, networks), '已复制设备和接线，保存后生成独立组网。')
    }
    const withSwitch = selected.some(d => d.kind === 'switch') && selected.some(d => d.kind !== 'switch')
    const hasPair = selected.some(d => d.kind === 'host') && selected.some(d => d.kind === 'array')
    const mixed = withSwitch && hasPair
    const canReview = withSwitch || hasPair
    const scope = JSON.stringify([snapshot?.revision, generation, draft.id, draft.deviceIds])
    const probe = probeResult?.scope === scope ? probeResult : null
    const samples = probe?.samples
    const pendingEvidence = !changed && draft.id && !probe?.saved && !probe?.warning &&
      samples?.some(row => draft.links.some(w => sameSocket(row.a, w.a) || sameSocket(row.a, w.b)))
    const endpoints = React.useMemo(() => endpointIndex(selected), [selected])
    const observations = React.useMemo(() => canReview
      ? withSavedProbes(findTopologyPeers(selected, [], samples), endpoints, draft, snapshot, probe?.rechecking)
      : [], [selected, canReview, samples, draft, endpoints, snapshot, probe?.rechecking])
    const statuses = React.useMemo(() => assessWires(draft.links, endpoints, observations).map(item => {
      const wire = draft.links[item.index]
      const saved = snapshot?.wire_history?.[wireHistoryKey(draft.id, wire)]
      if (item.state !== 'wait' || probe?.rechecking?.some(end => sameSocket(end, wire.a) || sameSocket(end, wire.b)) ||
          samples?.some(row => sameSocket(row.a, wire.a) || sameSocket(row.a, wire.b))) return item
      if (!saved) return item.manual ? { ...item, state: 'manual', label: '手动登记' } : item
      const { label, detail } = wireRecord(saved)
      return { ...item, evidence: label + ' · ' + detail }
    }), [draft.id, draft.links, endpoints, observations, samples, snapshot, probe?.rechecking])
    const peers = React.useMemo(() => {
      if (!canReview) return []
      const registered = wireIndex(draft.links)
      const allowed = new Map(observations.filter(r => r.canProbe).map(r => [socketKey(r.a), r]))
      return findTopologyPeers(selected, draft.links, samples).map(row => {
        // A recorded wire can also be wrong. Match the same eligibility
        // checks as the server without treating a saved wire as evidence.
        const observed = allowed.get(socketKey(row.a))
        if (observed?.restored && (row.status !== 'conflict' || row.arpConflict)) {
          const i = registered.get(socketKey(observed.a))
          if (i !== undefined && registered.get(socketKey(observed.b)) === i) {
            return { ...observed, status: 'existing', confirmed: true }
          }
          return { ...observed, status: 'conflict', registrationMismatch: true, reason: '上次实测对端与登记不符，请在拓扑中预览改接。' }
        }
        if (withSwitch) return row
        if (!observed || row.canProbe) return row
        const details = observed.status === 'unresolved' ? observed : row
        return { ...details, canProbe: true, attempted: observed.attempted }
      })
    }, [selected, draft.links, withSwitch, canReview, samples, observations])
    function openReview(item) {
      if (item && withSwitch && !mixed && bound.length && !deviceDirty) {
        void refreshDevices(bound)
        return
      }
      const port = item && [item.left, item.right].find(x => x.device.kind === 'host')
      setTargetPort(port ? socketKey(port.end) : '')
      setReview(true)
    }
    function deleteWire(wire) {
      if (busy || !draft.links.includes(wire)) return
      const links = draft.links.filter(item => item !== wire)
      const problem = missingConnections(selected, links)
      const pair = [wire.a, wire.b].map(end => endpoints.get(socketKey(end))?.label || end.portId).join(' ↔ ')
      if (problem) {
        setEditing(true)
        setFold(false)
      }
      edit({ links }, { removed: true, message: '已从草稿删除接线 ' + pair + '。' +
        (problem ? problem + '可重新接线或撤销。' : '') })
    }
    function rewire(index, anchor, end) {
      const wire = draft.links[index]
      if (!wire || busy || !endpoints.has(socketKey(end)) || !endpoints.has(socketKey(anchor))) return
      if (!sameSocket(anchor, wire.a) && !sameSocket(anchor, wire.b)) return
      const problem = connectionError(anchor, end, wireIndex(draft.links))
      if (problem) return setError(problem)
      const updated = sameSocket(anchor, wire.a) ? { ...wire, b: end } : { ...wire, a: end }
      edit({ links: draft.links.map((l, i) => i === index ? updated : l) }, '改接已加入草稿，保存组网后生效。')
    }
    async function probePorts(ports, controller, progress, method, automatic) {
      if (inflight.current || deviceDirty || (withSwitch && (!mixed || method !== 'tcpdump')) || !ports.length) return
      const members = automatic?.members || selected
      const revision = automatic?.revision ?? snapshot.revision
      const batch = JSON.stringify([revision, generation, draft.id, draft.deviceIds])
      inflight.current = controller
      setBusy('probe')
      const capture = method === 'tcpdump'
      const hosts = members.filter(d => d.kind === 'host' && ports.some(p => p.deviceId === d.id))
      const run = automatic?.run || process.begin(mixed ? '混合探测' : capture ? '直连探测' : '收发计数', hosts.length)
      if (mixed || automatic) run.phase(mixed ? '双标记探测' : '直连探测', hosts.length)
      let uploaded = false
      // A failed recheck must not resurrect an earlier match. Keep results
      // for other ports and publish this batch only after every host replies.
      const picked = new Set(ports.map(socketKey))
      const kept = (automatic ? [] : samples || []).filter(r => !picked.has(socketKey(r.a)))
      const next = [...kept]
      // A different port finishing later cannot clear a failed or cancelled
      // retest. Only a new receipt for that same socket supersedes it.
      const unresolved = (probe?.scope === batch ? probe.rechecking || [] : [])
        .filter(end => !picked.has(socketKey(end)))
      const rechecking = [...unresolved, ...ports]
      setProbeResult({ scope: batch, samples: kept, rechecking })
      // A cleanup receipt can arrive after the log was closed. Attach it
      // only to this batch, even when another batch has the same scope.
      // Both sides use the deviceIds order, independent of library order.
      const arrays = members.filter(d => d.kind === 'array')
      const receive = event => {
        const array = arrays[event.arrayIndex - 1]
        const port = array?.ports[event.portIndex - 1]
        run.append(array ? { ...event, receiver: [array.name, event.controller && event.controller + ' 控',
          port?.observed?.slotPort || port?.name].filter(Boolean).join(' · '),
          ...(port && { receiverSocket: socketKey({ deviceId: array.id, portId: port.id }) }) } : event)
        if (event.stage === 'receipt') setProbeResult(prev =>
          prev?.scope === batch && prev.samples === kept ? { ...prev, receipt: event } : prev)
      }
      const stopped = () => setProbeResult({ scope: batch, samples: kept, rechecking,
        warning: capture ? '已请求停止探测，远端清理待确认。' : '已请求停止探测，未修改接线。' })
      controller.signal.addEventListener('abort', stopped, { once: true })
      try {
        for (const [i, d] of hosts.entries()) {
          run.step(i + 1, d.name, d.id)
          const portIds = ports.filter(p => p.deviceId === d.id).map(p => p.portId)
          progress((hosts.length > 1 ? (i + 1) + '/' + hosts.length + ' · ' : '') + d.name +
            ' · ' + portIds.length + ' 个口' + (capture ? ' · tcpdump 探测与清理中' : ' · 正在核对收发计数'))
          const result = await observeOperation(request, '/api/pangea-companion/environments', {
            method: 'POST', signal: controller.signal, body: JSON.stringify({ action: 'probe_direct', method,
              revision, deviceIds: draft.deviceIds, hostId: d.id, portIds, ...(mixed && { mixed: true }),
              ...(automatic && { automatic: true }),
              ...(snapshot.probePolicy && { policyRevisions: Object.fromEntries(portIds.map(portId => {
                const key = socketKey({ deviceId: d.id, portId })
                return [key, snapshot.probePolicy[key]?.revision]
              })) }) }),
          }, event => {
            const portId = portIds[event.sourceIndex - 1]
            if (!portId) return receive(event)
            const port = d.ports.find(item => item.id === portId)
            receive({ ...event, socket: socketKey({ deviceId: d.id, portId }),
              message: (port.hostObserved?.name || port.name) + ' · ' + event.message })
          })
          if (controller.signal.aborted) return
          const skipped = result?.cleanup === 'not-started' && result.measurements?.every(row => row.reason && !row.b)
          if (capture && !skipped && result?.cleanup !== 'verified') throw new Error('远端清理待确认，未采用本轮结果。')
          if (!probeMatches(result?.measurements, d.id, portIds, method, mixed)) {
            throw new Error((mixed ? '端口或双标记回执不完整，未采用本轮结果。' : '返回的主机端口或探测方式不符，未采用本轮结果。') +
              (skipped ? '未上传工具。' : capture ? '临时工具已清理。' : ''))
          }
          if (capture && !skipped) uploaded = true
          const missingCoverage = capture && !result.coverage
          next.push(...result.measurements.map(row => missingCoverage || incompleteProbe(row, result.coverage)
            ? { ...row, incomplete: true } : row))
        }
        const results = findTopologyPeers(members, draft.links, next)
        const summary = mixed ? '已复核 ' + ports.length + ' 个主机口' : '已复核 ' + ports.length + ' 个物理口'
        run.finish(summary + (uploaded ? ' · 临时工具已清理' : capture ? ' · 未上传工具' : ''))
        setProbeResult({ scope: batch, samples: next, rechecking: unresolved, cleaned: uploaded, automatic: !!automatic })
        return results
      } catch (e) {
        if (controller.signal.aborted) return
        let warning = e?.message || '未收到探测结果。'
        if (capture && !/临时工具已清理|远端清理待确认|未上传工具/.test(warning)) warning += ' · 远端清理待确认'
        run.fail(warning)
        run.finish('探测失败，未采用本轮结果')
        setProbeResult({ scope: batch, samples: kept, warning, rechecking })
      } finally {
        if (controller.signal.aborted) run.finish('已停止探测，未采用本轮结果', true)
        controller.signal.removeEventListener('abort', stopped)
        if (inflight.current === controller) {
          inflight.current = null
          setBusy(false)
        }
      }
    }
    const suggested = peers.filter(p => p.status === 'matched' || p.status === 'candidate').length
    const pool = () => h('aside', { className: 'mt-pool', 'aria-label': '选择组网设备' },
      h('header', null, h('strong', null, '设备库'), h('span', null, '已选 ' + selected.length + ' / ' + devices.length)),
      devices.length > 5 && h('input', { type: 'search', 'aria-label': '筛选组网设备', placeholder: '名称、型号或地址',
        value: filter, onChange: e => setFilter(e.target.value) }),
      h('div', { className: 'mt-members' },
        filtered.map(d => h('div', { key: d.id, className: 'mt-member', 'data-kind': d.kind, 'data-chosen': draft.deviceIds.includes(d.id) },
          h('label', null,
            h('i', { className: 'mt-symbol' }, icon(d.kind === 'host' ? 'server' : d.kind, 19)),
            h('input', { type: 'checkbox', disabled: busy || !d.ports.length, 'aria-label': d.name, checked: draft.deviceIds.includes(d.id), onChange: () => toggleDevice(d) }),
            h('span', { className: 'mt-meta' }, h('b', { title: d.name }, d.name),
              h('small', null, d.address || kinds[d.kind], ' · ', d.ports.length ? d.ports.length + ' 口' : '待插卡'))),
          btn(null, () => requestDeleteDevice(d), {
            className: 'mt-member-del', glyph: 'trash', 'aria-label': '删除设备 ' + d.name,
            title: '从设备库删除 ' + d.name, 'data-testid': 'mt-pool-device-delete',
          }))),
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

    const progress = process.log && h(Process, { log: process.log, onDismiss: process.dismiss,
      onStop: ['采集设备', '自动发现'].includes(process.log.label) && inflight.current instanceof AbortController ? () => inflight.current?.abort?.() : null })
    const restoreView = () => { setEditing(false); setInitialDevice(''); setReview(false) }
    const switcher = h('select', { 'aria-label': '切换组网', disabled: busy, value: draft.id,
      onChange: e => changeNetwork(networks.find(n => n.id === e.target.value)) },
      !draft.id && h('option', { value: '' }, '新组网'),
      networks.map(n => h('option', { key: n.id, value: n.id }, n.name)))
    const collect = bound.length > 0 && btn('刷新设备', () => refreshDevices(bound), {
      glyph: 'refresh', disabled: busy || deviceDirty, title: deviceDirty ? '请先保存或取消正在编辑的设备' : '仅读取已绑定的 ' + bound.length + ' 台设备，不上传工具、不发测试帧',
    })
    const lastReading = selected.map(d => d.discovery || d.hostDiscovery || d.switchDiscovery)
      .map(scan => Date.parse(scan?.collectedAt)).filter(Number.isFinite).sort((a, b) => b - a)[0]
    const heading = () => h('div', { className: 'ts-head' },
      h('div', null, switcher, h('small', null, selected.length + ' 台设备　·　' + draft.links.length + ' 条接线' +
        (changed ? '　·　草稿未保存' : bound.length ? '　·　' + bound.length + ' 台已绑定' : '　·　手动登记') +
        (lastReading ? '　·　最近采集 ' + new Date(lastReading).toLocaleString('zh-CN', { hour12: false }) : '')),
        (note?.removed || changed && typeof note === 'string' && note) && h('small', { role: 'status' }, note.message || note)),
      h('div', { className: 'ts-row' },
        btn('新建', () => changeNetwork(), { glyph: 'add', 'aria-label': '新建组网' }),
        btn('编辑接线', () => { setEditing(true); setFold(false) }, { glyph: 'pen' }),
        history.length > 0 && btn('撤销', undo, { glyph: 'undo' }),
        collect,
        canReview && btn('自动发现拓扑', () => openReview(),
          { glyph: 'link', className: changed ? '' : 'mt-primary', title: '核对邻居记录、候选对端和接线冲突' }),
        (changed || pendingEvidence) && btn(pendingEvidence ? '保存探测结果' : '保存组网', saveNetwork, { glyph: 'save', className: 'mt-primary' })))
    return h('div', { className: 'mt-shell', 'data-testid': 'manual-topology' },
      h('style', null, topologyCss + hostPanelStyle + locatorStyle + studioCss + processCss), lights.banner,
      !deviceDirty && !(review && building) && progress,
      error && h('div', { className: 'mt-message', role: 'alert' }, h('span', null, error), btn('重新读取', reload)),
      pending && h('div', { className: 'mt-message', role: 'alert' }, h('span', null, pending.message),
        btn('取消', () => setPending(null)), btn(pending.action, () => { setPending(null); void pending.submit() }, { className: 'mt-danger' })),
      !snapshot && !error && h('div', { className: 'mt-wait', role: 'status' }, waitMark(h), '正在读取设备库…'),
      snapshot && (requestStage === 'read' || requestStage === 'migrate') &&
        h('div', { className:'mt-message', role:'status' }, waitMark(h), requestStage === 'read' ? '正在刷新设备库和组网…' : '正在保存连接…'),
      hasLocks && staleLocks && pane === 'devices' && h('div', { className: 'mt-message', role:'status' },
        waitMark(h, 'queued'), '占用状态同步中断，正在重试。当前显示上次记录。'),
      snapshot && h('div', { hidden: pane !== 'devices', className: 'mt-library' },
        h(Devices, { key: generation, devices, networks, renderLocate: lights.renderLocate, wiringDraft: draft, compared, onSave: saveDevices, onDelete: deleteDevice, busy, onBuild: include, addRequest, editRequest,
          onDirtyChange: setDeviceDirty, active: visible && pane === 'devices', deviceLocate,
          locks: snapshot.locks, migration: snapshot.migration, onMigrate: confirmMigration, onReload: reload,
          onRefresh: refreshDevices, wireStatuses: changed ? null : statuses, operationProgress: progress,
          onOpenNetwork: (id, deviceId) => {
            const network = networks.find(n => n.id === id)
            if (!network) return
            if (id === draft.id) { setInitialDevice(deviceId); setEditing(false); setReview(false) }
            else changeNetwork(network, deviceId)
            setPane('networks')
          },
          addToNetwork: adding && (draft.name || '新组网'),
          onSaveAndInclude: async (next, id, drafts) => { await saveDevices(next, drafts); include(id) } })),
      snapshot && h('div', { hidden: !building, className: 'mt-work', 'data-fold': fold },
        !overview && h('div', { className: 'mt-rail' },
          h('div', { className: 'mt-picker' },
            switcher,
            btn('新建', () => changeNetwork(), { glyph: 'add', 'aria-label': '新建组网', disabled: busy || !draft.id && !changed })),
          pool()),
        h('div', { className: 'mt-editor' },
          overview ? heading() : h('div', { className: 'mt-heading' },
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
              draft.id && draft.links.length > 0 && btn('查看拓扑', restoreView, { glyph: 'topology' }),
              collect,
              canReview && btn('自动发现拓扑' + (suggested ? ' · ' + suggested : ''), () => openReview(),
                { 'aria-label': '自动发现拓扑', glyph: 'link', className: suggested ? 'mt-detect' : '', title: '查看 LLDP 邻居、MAC 候选和接线冲突' }),
              btn(pendingEvidence ? '保存探测结果' : '保存组网', saveNetwork, { glyph: 'save', className: 'mt-primary', disabled: busy || !(changed || pendingEvidence) }),
              h('details', { className: 'mt-more',
                onKeyDown: e => { if (e.key === 'Escape') e.currentTarget.open = false },
                onBlur: e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false } },
                h('summary', { 'aria-label': '更多组网操作' }, '更多'),
                h('div', { onClick: e => { e.currentTarget.parentElement.open = false } },
                  draft.id && btn('另存为副本', copy),
                  btn('导出接线图', () => exportNetwork(draft, selected, statuses), { disabled: busy || !draft.links.length }),
                  btn('重新读取组网', reload),
                  draft.id && btn('删除组网', () => confirm('删除「' + base.name + '」和它的接线记录？设备会保留。', '确认删除', removeNetwork),
                    { className: 'mt-danger', 'aria-label': '删除组网' }))))),
          !overview && selected.length > 1 && h('details', { className: 'mt-verify-options', key: 'verify-options:' + draft.id },
            h('summary', null, '组网核验设置', (draft.service_topology || draft.stimulus_playbook) && ' · 已填写'),
            h('small', null, '仅用于当前组网，随组网一起保存。成员变更后需重新填写。请勿填写登录凭据。'),
            h('div', null, [['service_topology', '服务拓扑'], ['stimulus_playbook', '激励手册']].map(([key, label]) =>
              h('label', { key }, label, h('textarea', { 'aria-label': label, disabled: busy, rows: 3, maxLength: 16384, value: draft[key] || '',
                onChange: e => { setPending(null); setDraft({ ...draft, [key]: e.target.value }) } }))))),
          review && visible && building && canReview && h(PeerReview, {
            key: generation + '/' + draft.id, revision: snapshot.revision, probePolicy: snapshot.probePolicy,
            desktopVersion: snapshot.desktopVersion, onLocate: d => { setReview(false); editDeviceInLibrary(d) },
            devices: selected, rows: peers, links: draft.links, busy, dirty: deviceDirty,
            onProbe: probePorts, probe, progressView: progress, log: process.log, targetPort, mixed,
            onDiscover: bound.length ? options => refreshDevices(bound, options) : null,
            onRefresh: bound.length ? () => refreshDevices(bound) : null, onClose: () => setReview(false),
            onApply: added => edit({ links: [...draft.links, ...added] }, '已添加 ' + added.length + ' 条接线 · 保存组网后生效'),
          }),
          overview ? h(Studio, { key: JSON.stringify([draft.id, initialDevice]),
            devices: selected, links: draft.links, statuses, endpoints, busy, initialDevice, changes,
            onReview: canReview ? openReview : null, onRewire: rewire, onDeleteWire: deleteWire,
            onConnect: (a, b) => {
              if (busy || !endpoints.has(socketKey(a)) || !endpoints.has(socketKey(b))) return
              const current = wireIndex(draft.links)
              if (current.has(socketKey(a)) || connectionError(a, b, current)) return
              edit({ links: [...draft.links, { a, b }] }, '接线已加入草稿，保存组网后生效。')
            },
            onEditDevice: editDeviceInLibrary, onDeleteDevice: requestDeleteDevice,
            onVerify: !changed && onVerify ? index => {
              if (onVerify(networkHandoff(draft, snapshot.revision, index)) === false) setError('无法打开真机核验页面。')
            } : null, renderLocate: (device, port) => lights.renderLocate(device, port, busy) }) :
          selected.length < 2 ? choose() : h(Board, { key: draft.id, devices: selected, links: draft.links, changes, suggestions: peers, wireStatuses: statuses,
            note: note || (suggested ? { suggestion: true, message: '发现 ' + suggested + ' 条待核对接线', status: '虚线框标出未录入的端口，点击「自动发现拓扑」查看' } : ''),
            renderLocate: (device, port) => lights.renderLocate(device, port, busy),
            onChange: (links, message) => edit({ links }, message), onDeleteWire: deleteWire, onRemoveDevice: toggleDevice, onUndo: undo, canUndo: !!history.length,
            busy, visible: visible && building })),
        selected.length < 2 && history.length > 0 && h('div', { className: 'mt-restore' }, btn('撤销', undo))))
  }
}
