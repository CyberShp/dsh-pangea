import { resolveWiringPaths } from './verification-paths.js'
import { createVerificationMap } from './verification-map.js'
import { observedLink, observedState } from './dorado-discovery.js'
import { cableStatus, wireNumber, wireRecord, wireStates } from './manual-wiring.js'
import { deskIcon } from './verification-workspace-ui.js'

// Shared by the case/batch panel and the direct-risk / fault-injection workspace.
const endpoint = '/api/pangea-companion/environments'
export const verificationEnvironmentsUrl = endpoint + '?include_networks=1'
const labels = { host: '测试主机', array: '存储阵列' }

export function verificationOptions(h, environments, networks, label) {
  const wired = networks.filter(n => n.id.startsWith('network:'))
  const devices = networks.filter(n => n.id.startsWith('device:'))
  const combined = networks.filter(n => n.id === 'combination:temporary')
  const bound = new Set(devices.flatMap(n => [...n.targets.host, ...n.targets.array].map(item => item.profile_id)))
  const pairs = environments.filter(env => env.host && env.array)
  const pending = environments.filter(env => !(env.host && env.array) && !bound.has(env.id))
  const group = (name, items, describe) => items.length ? h('optgroup', { key: name, label: name },
    items.map(item => h('option', { key: item.id, value: item.id }, describe(item)))) : null
  return [
    group('单设备', devices, n => {
      const options = n.targets.host.length ? n.targets.host : n.targets.array
      return [n.name, n.targets.host.length ? labels.host : labels.array,
        options.length > 1 ? options.length + ' 条连接' : options[0].address].join(' · ')
    }),
    group('临时组合', combined, n => n.name + ' · 无接线'),
    group('已保存组网', wired, n => {
      const conflicts = n.links.filter(line => line.peer_conflict).length
      const count = n.links.filter(line => !line.peer_conflict && (line.evidence?.strength === 'candidate' || line.evidence?.stale)).length
      return n.name + ' · ' + n.links.length + ' 条接线' + (conflicts ? ' · ' + conflicts + ' 条接线不符' : '') +
        (count ? ' · ' + count + ' 条待复核' : '')
    }),
    group('历史组合', pairs, label),
    group('未关联设备的旧连接', pending, label),
  ]
}

const pathLabels = { target: '目标', control: '对照' }
const pathColors = { target: '#24598a', control: '#555b72' }
const flexRow = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }
const muted = { color: '#52647a', fontSize: 12 }

function businessInterface(h, path, role, picker, hints) {
  const candidates = path.host_candidates || []
  const picked = picker?.interfaces[role]
  const nic = hints?.host_nic || path.host_nic
  const current = candidates.find(row => row.nic === nic)
  const ip = hints?.host_ip || (nic === path.host_nic ? path.host_ip : '')
  const chain = current?.via?.join(' → ') || nic
  if (!picker) {
    if (!ip && !candidates.length && nic === path.host_nic) return null
    return h('small', { style: muted }, ['业务接口', chain || '未指定', ip].filter(Boolean).join(' · '))
  }
  if (!candidates.length && !picked) return ip && h('small', { style: muted }, '业务 IP · ' + ip)
  const choices = candidates.flatMap(({ nic, ips }) => (ips.length ? ips : ['']).map(ip => ({
    nic, ip, text: [nic, ip || '无业务 IP'].join(' · '),
  })))
  const index = choices.findIndex(c => c.nic === picked?.nic && c.ip === (picked.ip || ''))
  const label = pathLabels[role] + '业务接口'
  const auto = picker.automatic[role]
  const middle = current?.via.slice(1, -1).join(' → ')
  const fallback = choices.filter(c => c.ip).length > 1
    ? (auto.host_nic ? auto.host_nic + ' · 多个业务地址，按需选择' : '多个业务地址，按需选择')
    : (auto.host_nic ? '跟随物理口 · ' + auto.host_nic : '请选择业务接口')
  const autoText = auto.host_ip ? '自动 · ' + auto.host_nic + ' · ' + auto.host_ip : fallback
  return h('label', { style: { ...flexRow, gap: 6, marginTop: 3 } },
    h('small', { style: muted }, middle ? '业务接口 · 经 ' + middle : '业务接口'),
    h('select', { 'aria-label': label, title: [chain, ip].filter(Boolean).join(' · '), value: index < 0 ? (picked ? 'nic' : '') : String(index), disabled: picker.busy,
      style: { minWidth: 0, flex: '0 1 auto', maxWidth: '100%', width: 'auto', fontSize: 12, minHeight: 28, padding: '3px 6px' },
      onChange: e => {
        const choice = choices[e.target.value]
        picker.choose(role, choice && { nic: choice.nic, ...(choice.ip && { ip: choice.ip }) })
      } },
      h('option', { value: '' }, autoText),
      picked && index === -1 && h('option', { value: 'nic', disabled: true }, picked.nic +
        (candidates.some(row => row.nic === picked.nic) ? ' · 请选择业务 IP' : ' · 本次未匹配')),
      choices.map(({ text }, i) => h('option', { key: i, value: String(i) }, text))),
    ip?.length > 15 && h('small', { style: muted }, ip))
}

function pathOverview(h, paths, links, picker, hints) {
  if (!paths) return null
  const chain = (path, nic) => path?.host_candidates?.find(row => row.nic === nic)?.via || []
  const control = chain(paths.control, paths.control?.host_nic)
  const shared = chain(paths.target, hints?.host_nic || paths.target.host_nic).filter(nic => control.includes(nic))
  return h('div', { style: { display: 'grid', gap: 6, margin: '6px 0',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 425px), 1fr))' } },
    Object.entries(pathLabels).map(([role, label]) => {
      const path = paths[role]
      if (!path) return null
      let host
      let array
      const switches = new Map()
      for (const index of path.link_indices) {
        const wire = links[index]
        for (const end of [wire.a, wire.b]) {
          if (end.role === 'switch') {
            const ports = switches.get(end.device) || []
            ports.push(end.port)
            switches.set(end.device, ports)
          }
          if (end.role === 'host') host = path.host_physical_nic || path.host_nic || end.port
          if (end.role === 'array') array = path.array_port || end.port
        }
      }
      const hops = [...switches].map(([device, ports]) => device + ' (' + ports.join(' / ') + ')')
      const route = host ? [host, ...hops, array] : [array, ...hops]
      const records = path.link_indices.map(i => wireRecord(links[i].evidence))
      const review = records.some(record => record.review)
      const overrides = role === 'target' && hints
      return h('div', { key: role, 'data-testid': 'path-' + role,
        style: { display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr)', gap: 8, alignItems: 'baseline',
          borderLeft: '3px solid ' + pathColors[role], background: '#fff', padding: '6px 8px', borderRadius: 5 } },
        h('b', { style: { color: pathColors[role] } }, label + '路径'),
        h('div', { style: { minWidth: 0 } },
          h('div', null, route.filter(Boolean).join(' → ') || '已选 ' + path.link_indices.length + ' 段',
            path.controller && h('small', { style: { ...muted, display: 'inline-block', marginInlineStart: 6 } }, '端口所属 ' + path.controller + ' 控')),
          h('div', { style: { ...muted, color: review ? '#865511' : muted.color }, 'data-testid': 'wiring-evidence-' + role },
            records.map((record, i) => '#' + wireNumber(path.link_indices[i]) + ' ' + record.label).join('　'),
            review && ' · 建议执行前复核',
            switches.size > 0 && ' · 交换机转发待验证'),
          host && businessInterface(h, path, role, picker, overrides),
          overrides?.array_port && overrides.array_port !== path.array_port &&
            h('div', { style: muted }, '本次指定阵列端口 · ' + overrides.array_port)))
    }),
    shared.length > 0 && h('small', { style: { gridColumn: '1 / -1', color: '#805417' } },
      '两条路径共用 ' + shared.join(' → ') + '，操作该接口可能同时影响两条路径。'))
}

function endpointLink(end) {
  return end.manual_link || observedLink(end.link_status)
}

function linkText(end) {
  if (!end.manual_link && observedState(end.link_status) === 'empty') return '采集 空口'
  const state = endpointLink(end)
  if (state === 'unknown') return 'Link 未知'
  return (end.manual_link ? '手动 ' : '采集 ') + (state === 'up' ? 'Up' : 'Down')
}

export function verificationWiring(h, network, picker, hints) {
  if (!network?.links?.length) return null
  const compact = picker?.compact
  const paths = picker?.paths || network.paths
  const statuses = network.links.map(({ a, b, peer_conflict }) =>
    peer_conflict ? wireStates.diff : cableStatus(endpointLink(a), endpointLink(b)))
  const conflicts = network.links.filter(line => line.peer_conflict).length
  const info = end => [end.host_missing && '本次未采到', end.card_model, end.wwpn && 'WWPN ' + end.wwpn, end.port_id && 'PortId ' + end.port_id,
    end.ips?.join('、'), end.bond, end.link_status, end.collected_at && new Date(end.collected_at).toLocaleString()].filter(Boolean).join(' · ')
  const jack = end => h('span', { title: info(end), style: { minWidth: 0 } }, end.device + ' · ' + end.port)
  const rows = network.links.map(({ a, b, label, note, evidence, peer_conflict }, i) => {
    const status = statuses[i]
    const record = wireRecord(evidence)
    const assigned = Object.keys(pathLabels).find(role => (picker?.picked[role] || paths?.[role]?.link_indices)?.includes(i))
    const disabled = picker && ![a, b].every(end => end.role === 'switch' || picker.selected[end.role]?.name === end.device)
    const metadata = [a, b].filter(end => info(end))
    return h('div', { key: i, 'data-cable-state': status.state, style: { ...flexRow, padding: '8px 10px', background: '#fff', borderRadius: 6,
      borderLeft: '3px solid ' + status.color, opacity: disabled ? .6 : 1 } },
    h('div', { style: { flex: '1 1 260px', minWidth: 0 } },
      h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)', alignItems: 'center', gap: '2px 8px' } },
        jack(a), h('span', { style: { ...muted, textAlign: 'center' } }, ' ↔ '), jack(b),
        h('small', { style: muted }, linkText(a)),
        h('small', { style: { ...muted, textAlign: 'center', whiteSpace: 'nowrap' } },
          h('b', { style: { color: status.ink, background: status.color, borderRadius: 5, padding: '1px 5px' } }, wireNumber(i)),
          ' ', status.label),
        h('small', { style: muted }, linkText(b))),
      peer_conflict && h('div', { style: { color: '#ad292b', fontSize: 13 }, 'data-testid': 'peer-conflict' }, peer_conflict),
      h('small', { style: { ...muted, color: record.review ? '#865511' : muted.color },
        'data-wire-source': evidence?.source || 'manual' }, record.label, !compact && ' · ' + record.detail),
      metadata.length || compact ? h('details', { style: muted },
        h('summary', { style: { cursor: 'pointer' } }, [label, '端口记录'].filter(Boolean).join(' · ')),
        compact && h('div', null, record.detail),
        metadata.map(end => h('div', { key: end.device }, end.device + ' · ' + info(end))),
        note && h('div', null, note)) :
        (note || label) && h('span', { style: muted }, [label, note].filter(Boolean).join(' · '))),
    picker ? h('div', { style: { ...flexRow, marginInlineStart: 'auto' } }, Object.entries(pathLabels).map(([role, name]) =>
      h('button', { key: role, type: 'button', disabled: disabled || picker.busy || Boolean(peer_conflict), className: 'lv-btn',
        'aria-label': '接线 ' + (i + 1) + ' ' + name + '路径', 'aria-pressed': assigned === role,
        style: { fontSize: 12, minHeight: 28, padding: '3px 10px', color: assigned === role ? '#fff' : pathColors[role],
          background: assigned === role ? pathColors[role] : undefined },
        onClick: () => picker.toggle(i, role) }, compact ? name + '路径' : name))) :
      assigned && h('strong', { style: { color: pathColors[assigned] } }, pathLabels[assigned] + '路径'))
  })
  const action = (title, onClick) => onClick && h('button', {
    type: 'button', className: 'pangea-lv-link', disabled: picker.busy, onClick,
  }, title)
  const restore = action('沿用上次路径', picker?.restore)
  const clear = action('清空选路', picker?.clear)
  const cables = [
    picker && h('div', { style: { ...flexRow, padding: '6px 0' } },
      h('button', { type: 'button', className: 'pangea-lv-link', 'aria-pressed': picker.showMap, onClick: picker.toggleMap },
        picker.showMap ? '接线清单' : '图上选线'),
      !picker.showMap && h('span', { style: { ...muted, flex: '1 1 240px' } },
        compact ? '经过交换机时需逐段选线，再次点击可取消。' : '按接线选择目标与对照。经过交换机时，逐段选到另一端。再次点击可取消。'),
      !compact && restore, !compact && clear),
    picker?.showMap ? h(picker.MapView, { links: network.links, picker, labels: pathLabels, roleColors: pathColors, statuses, linkText }) :
      h('div', { style: { display: 'grid', gap: 4, maxHeight: 280, overflowY: 'auto', padding: '3px 0' } }, rows)]
  const swap = action('互换目标与对照', picker?.swap)
  return h('div', { style: { minWidth: 0, overflowWrap: 'anywhere' } },
    !picker && network.array?.login_controller && h('small', null, '登录 ' + network.array.login_controller + ' 控'),
    pathOverview(h, paths, network.links, picker, hints),
    conflicts > 0 && h('small', { style: { color: '#ad292b' } },
      conflicts + ' 条接线不符，已排除在选路范围外。请到环境组网核对。'),
    compact ? h('div', { style: flexRow },
      picker.disclosure('paths', (paths?.target ? '更改路径' : '选择路径') + '（' + rows.length + ' 条接线）', 'cable'),
      swap, restore, clear, picker.controls) : swap,
    compact ? h('div', { id: picker.panelId + '-paths', hidden: picker.open !== 'paths' }, ...cables) : h('details', { style: { margin: '6px 0' } },
      h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, '已保存接线（' + rows.length + '）',
        picker && h('small', { style: muted }, '  选择本次路径（可选）')),
      ...cables))
}

// Remember cable identities and chosen interface names after a successful start. Re-read
// metadata and IPs from the current snapshot, never from browser storage.
function pathRefs(saved, map) {
  return Object.fromEntries(Object.keys(pathLabels).filter(role => saved[role]).map(role => [role, saved[role].map(map)]))
}

function rememberedPaths(key, network, selected, index) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key))
    if (!saved?.target || !network.link_keys) return null
    const picked = pathRefs(saved, id => index.get(id))
    if (resolveWiringPaths(network.links, picked, selected).paths) {
      const interfaces = {}
      for (const role of Object.keys(pathLabels)) {
        if (saved.nics?.[role]) interfaces[role] = { nic: saved.nics[role] }
      }
      return { picked, interfaces }
    }
  } catch { /* local storage is optional */ }
  return null
}

export function networkRecovery(h, check) {
  if (!check) return null
  const title = check.status === 'changed' ? '仍有变化' : check.status === 'unchanged' ? '已核对项与基线一致' : '信息不全'
  const rows = check.rows || check.changes || []
  const matches = rows.filter(row => row.status === 'unchanged')
  const changes = rows.filter(row => row.status !== 'unchanged' && !row.unknown)
  const missing = rows.filter(row => row.unknown)
  const line = (row, i) => {
    const roles = row.roles || []
    const label = roles.length > 1 ? '共用' : pathLabels[roles[0]]
    const state = row.unknown ? '未确认' : row.status === 'unchanged' ? '一致' : '变化'
    const before = row.before || '未采到'
    const after = row.after || '未采到'
    return h('div', { key: i, style: { ...flexRow, rowGap: 2, padding: '5px 0', borderTop: '1px solid #e4ebf0' } },
      h('div', { style: { ...flexRow, flex: '1 1 236px', gap: 6 } },
        label && h('b', { style: { color: roles.length === 1 ? pathColors[roles[0]] : '#516071' } }, label),
        h('span', null, [labels[row.target], row.port, row.field === 'ips' ? 'IP' : 'Link'].join(' · '))),
      h('span', { style: { flex: '1 1 148px' } }, before + ' → ' + after),
      h('small', { style: { color: row.unknown ? '#755818' : row.status === 'unchanged' ? '#166455' : '#9f391d' } },
        row.reason ? '未核对 · ' + row.reason : state))
  }
  const receipts = (list, label) => list?.length ? h('div', { style: muted }, label + ' · ' + list.join('、')) : null
  return h('details', { 'data-testid': 'network-recovery', style: { margin: '8px 0', overflowWrap: 'anywhere' } },
    h('summary', { style: { cursor: 'pointer', color: check.status === 'unchanged' ? '#166455' : '#91581c' } },
      '网络恢复核对 · ' + title + ' · 已核对 ' + check.checked + ' 项' +
      (changes.length ? ' · 变化 ' + changes.length + ' 项' : '') + (check.unknown ? ' · 未确认 ' + check.unknown + ' 项' : '')),
    !!rows.length && h('small', { style: muted }, '预检 → 清理后 · 共用接口只统计一次'),
    changes.map(line), missing.map(line),
    matches.length > 0 && (changes.length || missing.length
      ? h('details', null, h('summary', { style: { cursor: 'pointer' } }, '与基线一致的 ' + matches.length + ' 项'), matches.map(line))
      : matches.map(line)),
    receipts(check.before_command_ids, '预检回执'), receipts(check.command_ids, '复查回执'))
}

// Save the new SSH record and its binding as one transaction. Only the
// connection id goes into the device itself.
function Connection({ React, request, role, device, revision, refresh, disabled }) {
  const h = React.createElement
  const [state, setState] = React.useState('')
  const [error, setError] = React.useState('')
  const [useKey, setUseKey] = React.useState(false)
  const draft = React.useRef({})
  const busy = disabled || state === 'saving'
  const address = device.address
  const title = address ? '补充 SSH 连接' : '补充管理地址'
  const input = (field, label, type = 'text', value = '') => h('label', { className: 'pangea-lv-field', key: field },
    h('span', null, label), h('input', { type, autoComplete: 'off', disabled: busy, defaultValue: value,
      'aria-label': device.name + ' ' + label, ref: el => { draft.current[field] = el } }))
  const save = async () => {
    if (busy) return
    setError('')
    setState('saving')
    try {
      const values = Object.fromEntries(Object.entries(draft.current).filter(([, el]) => el).map(([key, el]) => [key, el.value]))
      const api = '/api/pangea-companion/manual-topology'
      const ip = address || values.ip.trim()
      if (!ip) throw new Error('请填写设备管理地址。')
      const connectionDrafts = []
      const update = { address: ip, connectionIds: [] }
      if (address) {
        const endpoint = { ...values, ip, auth_kind: useKey ? 'key' : 'password' }
        if (!endpoint.username?.trim() || !(useKey ? endpoint.key_path?.trim() : endpoint.password)) {
          throw new Error('请填写 SSH 用户名及密码或私钥路径。')
        }
        const id = 'env-' + globalThis.crypto.randomUUID()
        update.connectionIds.push(id)
        connectionDrafts.push({ kind: role, id, name: device.name, create: true, endpoint })
      }
      const snapshot = await request(api)
      if (revision !== snapshot.revision) throw new Error('组网已变更，请重新读取。')
      const devices = snapshot.devices.map(d => d.id === device.device_id ? { ...d, ...update } : d)
      await request(api, { method: 'POST', body: JSON.stringify({ devices, networks: snapshot.networks, revision, connectionDrafts }) })
      setState('')
      refresh()
    } catch (e) {
      setState('edit')
      setError(e.message)
    }
  }
  if (!state) return h('button', { type: 'button', className: 'pangea-lv-link', disabled,
    onClick: () => setState('edit') }, title)
  return h('div', { className: 'pangea-lv-card', style: { margin: '6px 0', padding: 10 } },
    h('div', null, device.name + ' · ' + (address || '设备管理地址')),
    address ? h('div', { className: 'pangea-lv-grid' },
      input('username', 'SSH 用户名'), input('port', 'SSH 端口', 'number', '22'),
      h('label', { className: 'pangea-lv-field' }, h('span', null, '认证方式'),
        h('select', { value: useKey ? 'key' : 'password', disabled: busy, onChange: e => setUseKey(e.target.value === 'key') },
          h('option', { value: 'password' }, '密码'), h('option', { value: 'key' }, '私钥'))),
      useKey ? input('key_path', '私钥路径') : input('password', 'SSH 密码', 'password'),
      useKey && input('passphrase', '私钥口令（可选）', 'password')) : input('ip', '管理地址'),
    error && h('div', { role: 'alert' }, error),
    h('button', { type: 'button', className: 'lv-btn', disabled: busy, onClick: () => { setState(''); setError('') } }, '取消'),
    h('button', { type: 'button', className: 'lv-btn primary', disabled: busy, onClick: save },
      address ? '加密保存到设备管理' : '保存到设备管理'))
}

// Handoffs contain only a saved revision and stable endpoint IDs. Never
// substitute another link at the same ordinal or choose among SSH profiles.
export function wireHandoff(network, handoff) {
  if (!handoff || network?.id !== handoff.id) return null
  if (handoff.device_selection) {
    const saved = handoff.device_selection
    const choice = {}
    for (const role of Object.keys(labels)) {
      const source = saved[role]
      const items = network.targets[role]
      if (!source && !items.length) continue
      const match = items.find(item => item.device_id === source?.device_id && item.profile_id === source.profile_id)
      if (!match || match.profile_version !== source.profile_version ||
          match.binding_revision !== source.binding_revision || match.login_controller !== source.login_controller) {
        return { stale: true }
      }
      choice[role] = match.key
    }
    return { choice }
  }
  const at = network.link_keys?.indexOf(handoff.key) ?? -1
  if (handoff.revision !== network.revision || at < 0) return { stale: true }
  if (network.links?.[at]?.peer_conflict) return { stale: true, conflict: network.links[at].peer_conflict }
  const ids = handoff.key.split('|').map(ref => ref.split('/')[0])
  const choice = {}, devices = {}
  for (const role of Object.keys(labels)) {
    const matches = network.targets[role].filter(item => ids.includes(item.device_id))
    if (matches.length) devices[role] = matches[0].device_id
    if (matches.length === 1) choice[role] = matches[0].key
  }
  return { choice, devices, refs: { target: [handoff.key] }, revision: network.revision, at }
}

export function useVerificationNetwork(React, { network, environmentId, environments, busy, refresh, request, error, handoff, compact = false }) {
  const h = React.createElement
  const [choice, setChoice] = React.useState({})
  const [draft, setDraft] = React.useState(null)
  const MapView = React.useMemo(() => createVerificationMap(React), [])
  const [showMap, setShowMap] = React.useState(false)
  const [open, setOpen] = React.useState('')
  const panelId = React.useId()
  React.useEffect(() => {
    const start = wireHandoff(network, handoff)
    setChoice(start?.choice || {})
    setDraft(start)
    setShowMap(Boolean(start?.refs))
    setOpen(start?.refs ? 'paths' : '')
  }, [network?.id, handoff?.requestId])
  if (!network) {
    const direct = environments.find(env => env.id === environmentId) || (!environmentId && environments.length === 1 && environments[0])
    return { fields: error && h('div', { role: 'alert' }, error),
      ...(direct?.updated_at && { payload: { network_selection: { profile_version: direct.updated_at } } }) }
  }
  const wired = network.id.startsWith('network:')
  const mode = wired ? '组网' : network.id.startsWith('device:') ? '单设备' : '临时组合'
  const env = { id: network.id, name: network.name, device_ids: [] }
  const selected = {}
  const selection = { revision: network.revision }
  const fields = []
  const connections = []
  let issue = ''
  for (const role of Object.keys(labels)) {
    const items = network.targets[role]
    if (!items.length) continue
    const item = items.find(i => i.key === choice[role]) || (items.length === 1 ? items[0] : null)
    const profile = option => environments.find(row => row.id === option.profile_id)
    const shortLabel = option => [option.name, option.login_controller && '登录 ' + option.login_controller + ' 控',
      option.address || '缺管理地址'].filter(Boolean).join(' · ')
    // Keep profile names in the picker if otherwise two logins look identical.
    const brief = compact && new Set(items.map(shortLabel)).size === items.length
    const describe = (option, concise = false) => {
      const source = profile(option)
      const ssh = source?.[role]
      const details = ssh ? !concise && [source.name, ssh.username, ssh.port].filter(Boolean).join(' · ') : option.address && '缺 SSH 连接'
      return [shortLabel(option), details].filter(Boolean).join(' · ')
    }
    if (compact && item) connections.push(h('div', { key: role }, labels[role] + ' · ' + describe(item)))
    fields.push(h('div', { key: role, style: { minWidth: 0, margin: compact ? 0 : '5px 0', overflowWrap: 'anywhere' } },
      items.length === 1 && compact ? h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
        deskIcon(h, role === 'host' ? 'host' : 'server', 21),
        h('div', { style: { minWidth: 0 } },
          h('div', null, [role === 'host' ? '主机' : '阵列', item.name, item.login_controller && '登录 ' + item.login_controller + ' 控'].filter(Boolean).join(' · ')),
          h('div', { className: 'cv-address' }, item.address || '缺管理地址')))
        : items.length === 1 ? h('div', { className: 'pangea-lv-field', style: { marginBottom: 0 } },
        h('span', null, labels[role]), h('span', { style: { minHeight: 32, alignContent: 'center', fontWeight: 400 } }, describe(item)))
        : h('label', { className: 'pangea-lv-field', style: { gridTemplateColumns: 'minmax(0,1fr)', marginBottom: 0 } }, h('span', null, labels[role]),
          h('select', { 'aria-label': mode + labels[role], disabled: Boolean(busy), value: item?.key || '',
            onChange: e => {
              const next = items.find(o => o.key === e.target.value)?.device_id
              const bound = draft?.devices?.[role] || item?.device_id
              if (bound && bound !== next) setDraft(null)
              setChoice({ ...choice, [role]: e.target.value })
            } },
            h('option', { value: '' }, '请选择设备和 SSH 连接'),
            items.map(o => h('option', { key: o.key, value: o.key }, describe(o, brief))))),
      item && !item.profile_id && (item.needs_repair ? h('small', null, '请到设备管理核对已绑定的 SSH 连接和采集来源。')
        : h(Connection, { key: network.id + item.key + item.address, React, request, role,
          device: item, revision: network.revision, refresh, disabled: Boolean(busy) }))))
    if (!item) issue ||= '请选择目标' + labels[role] + '。'
    else if (!profile(item)?.[role]) issue ||= '补齐管理地址和 SSH 连接后即可核验。'
    else if (profile(item)[role].ip !== item.address || (profile(item).updated_at || '') !== (item.profile_version || '')) {
      issue ||= '设备连接已变更，请重新读取。'
    } else {
      selected[role] = item
      selection[role] = item.key
      if (item.profile_version) {
        selection.profile_versions ??= {}
        selection.profile_versions[role] = item.profile_version
      }
      if (!wired && item.binding_revision) {
        selection.binding_revisions ??= {}
        selection.binding_revisions[role] = item.binding_revision
      }
      env[role] = { ...profile(item)[role] }
      env.device_ids.push(item.device_id)
    }
  }
  if (!fields.length) issue = '该组网没有可核验的主机或阵列。'
  const originalPair = selected.host && selected.host.profile_id === selected.array?.profile_id
  const detached = Object.keys(selected).filter(role => selected[role].paired && !originalPair)
  for (const role of detached) {
    if (!selected[role].bound) issue ||= '旧记录请选同一套主机和阵列，或先在设备管理中确认各自的 SSH 连接。'
    delete env[role].test_resources
    env[role].protected = { ...env[role].protected, strict_isolation: true }
  }
  if (!wired) env.name = Object.values(selected).map(item => item.name).join(' + ') || network.name
  const savedKey = 'pangea.wiring.v1:' + JSON.stringify([network.id, selected.host?.device_id, selected.array?.device_id])
  const refs = network.link_keys || network.links.map((_, i) => network.revision + ':' + i)
  const index = new Map(refs.map((id, i) => [id, i]))
  const incoming = draft?.refs && !draft.scope
  const stale = draft?.stale || (incoming && (draft.revision !== network.revision || !index.has(draft.refs.target[0])))
  if (stale) issue = draft.conflict ? '带入的接线不符。' + draft.conflict : wired
    ? '组网已变更，带入的接线已失效。请重新选择。' : '设备或连接已变更，请核对后重新选择。'
  const activeDraft = !stale && (incoming || savedKey === draft?.scope) ? draft : null
  const picked = activeDraft ? pathRefs(activeDraft.refs, id => index.get(id)) : {}
  const previous = wired && !issue && rememberedPaths(savedKey, network, selected, index)
  const hasPath = Boolean(picked.target || picked.control)
  const resolve = (request, interfaces) => resolveWiringPaths(network.links, request, selected, interfaces)
  const initial = resolve(hasPath ? picked : null)
  // Keep a completed target visible while adding the control path one segment at a time.
  const complete = initial.paths || (picked.control && picked.target && resolve({ target: picked.target }).paths)
  const interfaces = {}
  const missing = {}
  for (const role of Object.keys(pathLabels)) {
    const saved = activeDraft?.interfaces?.[role]
    if (!saved) continue
    const row = complete?.[role]?.host_candidates?.find(c => c.nic === saved.nic)
    if (row) {
      const ip = row.ips.includes(saved.ip) ? saved.ip : row.ips.length === 1 ? row.ips[0] : ''
      interfaces[role] = { nic: row.nic, ...(ip && { ip }) }
    } else if (complete?.[role] && complete[role].host_nic !== saved.nic) {
      missing[role] = { nic: saved.nic }
      issue ||= pathLabels[role] + '路径原业务接口 ' + saved.nic + ' 本次未匹配，请重新选择业务接口。'
    }
  }
  const customized = Object.keys(interfaces).length > 0
  const resolved = complete && customized ? resolve(initial.paths ? picked : { target: picked.target }, interfaces) : initial
  const available = resolved.paths || complete
  const paths = available && { ...available }
  issue ||= initial.issue || resolved.issue || ''
  if (initial.paths && resolved.paths && !Object.keys(missing).length) {
    selection.paths = picked
    if (customized) selection.host_interfaces = interfaces
  }
  // Keep the invalid choice attached to its wire until explicitly replaced.
  // Never display the new automatic NIC as the user's restored selection.
  for (const [role, saved] of Object.entries(missing)) {
    interfaces[role] = saved
    paths[role] = { ...paths[role], host_nic: undefined, host_ip: undefined }
  }
  const apply = (next, options = {}) => setDraft({
    scope: savedKey, refs: pathRefs(next, i => refs[i]), interfaces: options,
  })
  const toggle = (i, role) => {
    const next = {}
    const keep = {}
    for (const key of Object.keys(pathLabels)) {
      const items = (picked[key] || []).filter(index => index !== undefined && i !== index)
      if (role === key && !picked[key]?.includes(i)) items.push(i)
      if (items.length) next[key] = items
      if (role !== key && !picked[key]?.includes(i) && interfaces[key]) keep[key] = interfaces[key]
    }
    apply(next, keep)
  }
  const target = paths?.target
  const swap = both => ({ target: both.control, control: both.target })
  const disclosure = (id, title, icon) => h('button', { type: 'button', className: 'pangea-lv-link',
    'aria-expanded': open === id, 'aria-controls': panelId + '-' + id, onClick: () => setOpen(open === id ? '' : id) },
    deskIcon(h, icon, 15), title, h('span', { style: { transform: open === id ? 'rotate(-90deg)' : 'rotate(90deg)', display: 'inline-flex' } }, deskIcon(h, 'next', 14)))
  const reload = h('button', { type: 'button', className: 'pangea-lv-link', disabled: Boolean(busy), onClick: refresh },
    compact && deskIcon(h, 'refresh', 15), wired ? '重新读取组网' : '重新读取设备')
  const help = !wired && h('small', { style: muted }, '需要指定目标路径或对照路径时，请选择有接线的已保存组网。')
  const controls = compact && h(React.Fragment, null,
    (connections.length > 0 || help) && disclosure('connections', '连接详情', 'link'), reload)
  const picker = { MapView, showMap, toggleMap: () => setShowMap(prev => !prev),
    compact, open, panelId, disclosure, controls,
    paths, picked, selected, toggle, interfaces, automatic: complete, busy: Boolean(busy),
    choose: (key, value) => apply(picked, { ...interfaces, [key]: value }),
    swap: paths?.control && (() => apply(swap(picked), swap(interfaces))),
    restore: previous && (() => apply(previous.picked, previous.interfaces)), clear: hasPath && (() => setDraft(null)) }
  function remember() {
    if (!selection.paths || !network.link_keys) return
    const saved = { ...activeDraft.refs }
    if (customized) saved.nics = Object.fromEntries(Object.entries(interfaces).map(([role, { nic }]) => [role, nic]))
    try { window.localStorage.setItem(savedKey, JSON.stringify(saved)) } catch { /* optional */ }
  }
  return {
    env, issue, remember, defaults: target, payload: { network_selection: selection },
    // Switching the SSH login controller on a wired route does not switch
    // its physical endpoint. A temporary selection has no such path anchor.
    deviceScope: wired ? savedKey : JSON.stringify([network.id, ...Object.values(selected)
      .map(item => [item.key, item.profile_version, item.binding_revision])]),
    pathKey: target && JSON.stringify(target.link_indices.map(i => refs[i])),
    hostKey: target && JSON.stringify([target.host_nic, target.host_ip, interfaces.target?.nic]),
    fields: h('section', { key: network.id, className: compact ? 'cv-network' : 'pangea-lv-banner info', 'data-testid': 'verification-network',
      'aria-label': compact ? mode + ' · ' + network.name : undefined,
      style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: compact ? 10 : 4, margin: '10px 0', overflowWrap: 'anywhere' } },
      !compact && h('header', { style: { ...flexRow, justifyContent: 'space-between' } },
        h('strong', null, mode + ' · ' + network.name), reload),
      stale && h('button', { type: 'button', className: 'pangea-lv-link', disabled: Boolean(busy), onClick: () => setDraft(null) }, wired ? '取消带入，手动选路' : '确认当前选择'),
      incoming && !stale && h('small', null, '已带入接线 #' + String(draft.at + 1).padStart(2, '0') + '。' +
        (paths?.target ? '请确认目标路径。' : '请补齐设备和目标路径。')),
      h('div', { className: 'pangea-lv-grid', style: compact ? { padding: '12px 14px', alignItems: 'center',
        background: 'var(--cv-pale)', borderRadius: 9, gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,200px),1fr))' } : undefined }, fields),
      verificationWiring(h, network, picker),
      compact && !network.links.length && h('div', { style: flexRow },
        picker.clear && h('button', { type: 'button', className: 'pangea-lv-link', disabled: picker.busy, onClick: picker.clear }, '清空选路'), controls),
      compact ? h('div', { id: panelId + '-connections', hidden: open !== 'connections', style: muted }, connections, help) : help,
      detached.length > 0 && !issue && h('small', { style: muted }, '已保留设备保护项并开启严格隔离。原组合的测试资源、服务拓扑和激励手册不随设备带入。'),
      issue && h('div', { role: 'status', className: compact ? 'cv-alert' : undefined, style: compact ? undefined : { color: '#905110' } }, issue)),
  }
}
