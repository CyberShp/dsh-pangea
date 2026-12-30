import { portState } from './dorado-editor.js'
import { arrayDisplayDevice, arrayMappingText, observedState, pendingArrayPorts, portStateText, stateLink } from './dorado-discovery.js'
import { socketKey, wireIndex, wireNumber } from './manual-wiring.js'
import { endpointLabel, slotNames } from './manual-slots.js'
import { probeEligible } from './switch-peers.js'

// Inventory is the source of sockets. A missing peer is never a missing port.
// Only the server can confirm management routes and live identity at execution.
export function probeInventory(devices, rows, links = [], mixed = false, probePolicy) {
  const byPort = new Map()
  const registered = wireIndex(links)
  for (const row of rows) {
    byPort.set(socketKey(row.a), row)
    if (row.b && !byPort.has(socketKey(row.b))) byPort.set(socketKey(row.b), row)
  }
  const decisions = []
  const failedSwitch = mixed && devices.some(d => d.kind === 'switch' && (!d.switchDiscovery?.profile || d.switchDiscovery.failedAt))
  for (const d of devices) {
    const scan = d.discovery || d.hostDiscovery || d.switchDiscovery
    const slots = slotNames(d)
    for (const p of arrayDisplayDevice(d).ports) {
      if (p.displayOnly) {
        decisions.push({ device: d, label: p.name, key: d.id + '/' + p.id, link: 'unknown', status: '未采集',
          reasonCode: 'unreported', reason: p.downHint ? '发现断链标记 · 位置待核对' : '未登记 · 按卡件规格显示，无采集记录',
          canSend: false, canListen: false })
        continue
      }
      const a = { deviceId: d.id, portId: p.id }
      const key = socketKey(a)
      const policy = probePolicy?.[key]
      const row = byPort.get(key)
      const obs = p.hostObserved || p.observed || p.switchObserved
      const state = portState(d, p)
      const link = stateLink(state)
      const number = registered.get(key)
      const item = { a, key, device: d, status: portStateText(state), label: endpointLabel(p, slots.get(p.id)), link, number, row,
        slotPort: p.observed?.slotPort, preselected: policy?.preselected === true && policy.allowed === true }
      const add = (reasonCode, reason) => decisions.push({ ...item, reasonCode, reason,
        canSend: reasonCode === 'send', canListen: reasonCode === 'listen' })
      if (scan?.failedAt) add('failed', '采集失败，需重新采集')
      else if (!obs || !scan?.collectedAt) add('manual', '暂无采集数据，仅可手动接线')
      else if (state === 'stale') add('stale', '本次未采到，保留历史位置')
      else if (state === 'empty') add('empty', number === undefined ? '未登记' : '已登记接线，请检查空口')
      else if (link === 'down') add('down', number === undefined ? '未登记接线' : '已登记接线，链路未建立')
      else if (link !== 'up') add('unknown', '链路状态未确认')
      else if (d.kind === 'switch') add('switch', '用于核对邻居和动态 MAC')
      else if (obs.bond || obs.lacp) add('bond', '聚合成员不能独立探测，请核对 LACP 成员')
      else if (probePolicy != null && policy?.allowed !== true) add(policy?.reasonCode || 'protected',
        policy?.reason || '未取得该口的预检结果，请刷新设备')
      else if (d.kind === 'array') {
        const ctrl = obs.slotPort?.[0]
        const owner = scan.profiles?.find(p => p.controller && p.controller === ctrl)
        if (!owner?.id || !owner.ip || !scan.controllers?.includes(ctrl) || (d.connectionIds && !d.connectionIds.includes(owner.id))) {
          add('controller', (ctrl || '所属') + ' 控未绑定本控连接，请重新采集')
        }
        else if (!obs.nic) add('mapping', '未匹配网卡名 · ' + arrayMappingText(d, obs))
        else add('listen', obs.nic + ' · 可监听' + (obs.vrf ? ' · VRF ' + obs.vrf : ''))
      } else if (scan.system?.virtual || obs.kind === 'virtual') add('virtual', '虚拟接口无法探测物理接线')
      else if (obs.kind !== 'physical' || obs.parent || obs.vlan || obs.wwpn) add('logical', '非独立以太网物理口')
      else if (!scan.profile?.id || !scan.profile.ip || (d.connectionIds && !d.connectionIds.includes(scan.profile.id))) add('bound', '缺少主机管理连接')
      else if (failedSwitch) add('switch', '交换机采集不完整')
      else if (obs.lldpIssue) add('lldp', obs.lldpIssue === 'multiple' ? 'LLDP 发现多个邻居，请核对接线' : 'LLDP 记录不完整，请重新采集')
      else if (row?.status === 'conflict' && !probeEligible(row)) add('conflict', row.reason || '接线证据冲突')
      else if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,14}$/.test(obs.name || '')) add('name', '网卡名不符合探测要求')
      else if (probeEligible(row) && socketKey(row.a) === key && !obs.lldpNeighbor) add('send',
        (row.arpConflict ? 'ARP / ND 线索冲突' : obs.neighborMac ? '仅有邻居 MAC 线索' : '未发现 LLDP') + ' · 可探测，执行前复核管理路径')
      else if (row?.b) add('identified', row.reason || '已有对端记录')
      else if (obs.lldpNeighbor) add('lldp', '已有 LLDP 邻居，请核对对端标识')
      else add('mac', row?.reason || '没有可用的主动探测记录')
    }
    for (const p of pendingArrayPorts(d)) {
      const state = scan.failedAt ? 'unknown' : observedState(p.linkStatus)
      decisions.push({ device: d, label: p.slotPort, key: 'pending:' + d.id + '/' + p.slotPort,
        link: stateLink(state), status: portStateText(state),
        reasonCode: 'pending', reason: scan.unresolvedPorts?.includes(p) ? '端口归属冲突，请核对原有接线' : '待定位，请核对卡件槽位',
        canSend: false, canListen: false })
    }
  }
  return decisions
}

export function createProbeInventory(React) {
  const h = React.createElement
  return function PortInventory({ devices, decisions, onLocate, disabled }) {
    const [query, setQuery] = React.useState('')
    const search = query.trim().toLowerCase()
    const byDevice = new Map(devices.map(d => [d, []]))
    for (const item of decisions) {
      const title = item.status || (item.link === 'unknown' ? '未知' : item.link.toUpperCase())
      if (search && ![item.device.name, item.label, item.slotPort, title, item.reason].join(' ').toLowerCase().includes(search)) continue
      byDevice.get(item.device).push(h('span', { key: item.key, className: 'sp-port', 'data-link': item.link },
        h('b', null, item.label, ' · ', title), item.number !== undefined && h('small', null, '接线 #', wireNumber(item.number)),
        h('small', null, item.slotPort && item.slotPort + ' · ', item.reason)))
    }
    return h('section', { className: 'sp-inventory', 'aria-label': '全部物理口及探测条件' },
      h('div', { className: 'sp-inventory-head' }, h('b', null, '全部物理口 · ', decisions.length),
        h('input', { type: 'search', 'aria-label': '筛选物理口', placeholder: '设备、槽位、状态或原因', value: query, onChange: e => setQuery(e.target.value) })),
      devices.map(d => {
        const ports = byDevice.get(d)
        if (!ports.length && search) return null
        return h('div', { className: 'sp-device', key: d.id },
          h('details', { open: true, key: search ? 'search' : 'all' },
            h('summary', null, h('strong', null, d.name), ' · ', ports.length, ' 个口'),
            ports.length ? h('div', { className: 'sp-port-grid' }, ports) : h('small', null, '未采到端口')),
          onLocate && h('button', { type: 'button', disabled, onClick: () => onLocate(d),
            'aria-label': '查看设备 ' + d.name }, '查看设备'))
      }),
      search && ![...byDevice.values()].some(p => p.length) && h('small', null, '没有匹配的物理口'))
  }
}
