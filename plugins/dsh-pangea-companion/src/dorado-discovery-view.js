import { observedLink, pendingArrayPorts, placeDoradoGroup, scanDorado } from './dorado-discovery.js'
import { arrayPortChip, displayPortLink } from './dorado-editor.js'

export const discoveryCss = `
  .mt-devices .md-scan { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; overflow-wrap:anywhere; }
  .mt-devices .md-scan .md-field { flex:1 1 220px; }
  .mt-devices .md-scan .md-row { align-items:end; }
  .mt-devices .md-scan details { padding:7px 10px; border-radius:7px; background:#f4f7f6; font-size:13px; }
  .mt-devices .md-scan summary { cursor:pointer; }
  .mt-devices .md-scan .md-peer { display:flex; align-items:center; gap:6px; margin-top:7px; }
  .mt-devices .md-scan-result { color:#195f52; padding:9px 12px; background:#eaf6f1; border-radius:6px; font-size:13px; }
  .mt-devices .md-scan-warn { color:#824b10; background:#fff4df; padding:8px 10px; font-size:13px; border-radius:6px; }
  .mt-devices .md-unplaced { display:grid; gap:6px; padding:9px 0; }
`

export function arrayInventory(d) {
  const stamp = d.discovery
  const pending = pendingArrayPorts(d)
  const logged = stamp?.controllers || []
  const byController = new Map(logged.map(id => [id, { online: 0, named: 0 }]))
  let named = 0
  if (stamp && !stamp.failedAt) {
    const current = d.ports.filter(p => p.observed && p.observed.collectedAt === stamp.collectedAt).map(p => p.observed)
    for (const p of current.concat(pending)) {
      const id = p.slotPort[0]
      if (!byController.has(id)) byController.set(id, { online: 0, named: 0 })
      if (observedLink(p.linkStatus) !== 'up') continue
      const counts = byController.get(id)
      counts.online++
      if (logged.includes(id) && p.nic) { counts.named++; named++ }
    }
  }
  const login = (stamp?.failedAt ? '上次登录控 ' : '登录控 ') + (logged.join('/') || '未确认')
  const placement = (stamp?.unplaced?.length || 0) + ' 处待定位'
  return { pending, byController, logged, login, summary: login + ' · ' + placement + ' · 在线且有网卡名 ' + named + ' 口' }
}

export function scanSummary(d, inventory = arrayInventory(d)) {
  const stamp = d.discovery
  if (!stamp) return ''
  if (stamp.failedAt) return '采集失败 · 端口状态未知 · ' + inventory.summary
  const cards = (d.slots || []).filter(s => s.observed?.collectedAt === stamp.collectedAt).length
  const ports = d.ports.filter(p => p.observed?.collectedAt === stamp.collectedAt)
  const up = ports.filter(p => displayPortLink(d, p) === 'up').length
  const down = ports.filter(p => displayPortLink(d, p) === 'down').length
  return inventory.login + ' · 已定位 ' + cards + ' 张卡、' + ports.length + ' 口 · ' +
    up + ' 亮 / ' + down + ' 灭 / ' + (ports.length - up - down) + ' 未知' +
    (stamp.unplaced?.length ? ' · ' + stamp.unplaced.length + ' 处待定位' : '')
}

function scanResult(h, device, updated) {
  const inventory = arrayInventory(device)
  const failed = device.discovery.failedAt
  return h('div', { className: failed ? 'md-scan-warn' : 'md-scan-result', role: 'status' },
    scanSummary(device, inventory), updated && '。保存设备后同步到组网。',
    !failed && [...inventory.byController].map(([ctrl, { online, named }]) =>
      h('div', { key: ctrl }, ctrl + ' 控 · 在线 ' + online + ' 口 · ' + (inventory.logged.includes(ctrl)
        ? '已匹配网卡名 ' + named + ' 口' + (online > named ? '，其余在线口请展开查看原因' : '')
        : '未登录，仅有其他控制器的回显，请检查该控连接并重新采集'))))
}

function unplacedRows(h, device, model, disabled, change, setError) {
  const pending = device.discovery?.unplaced
  if (!pending?.length) return null
  const matrix = model.layout === 'matrix'
  const occupied = new Set(device.ports.filter(p => p.observed).map(p => p.id))
  const choices = matrix ? device.slots.filter(s => !s.observed && !s.portIds.some(id => occupied.has(id))) : []
  return h('details', { open: true },
    h('summary', null, '待定位的槽位 · ' + pending.length),
    h('p', { className: 'md-muted' }, matrix ? '按实物选择对应的 H/L 槽位，后续采集会沿用已确认的位置。'
      : '当前机型中找不到这些槽位，请核对机型和控制器连接。'),
    pending.map(g => h('div', { className: 'md-unplaced', key: g.source },
      h('div', { className: 'md-row' },
        h('strong', null, [g.source, g.card?.model, g.card?.runningState].filter(Boolean).join(' · ')),
        matrix && h('label', { className: 'md-field' }, h('select', {
          'aria-label': g.source + ' 对应实物槽位', disabled, value: '', onChange: e => {
            try { change(placeDoradoGroup(device, g.source, e.target.value)) }
            catch (error) { setError(error.message) }
          },
        }, h('option', { value: '', disabled: true }, '选择 H/L 槽位'),
        choices.map(s => h('option', { key: s.name, value: s.name }, s.name + (s.type ? ' · ' + s.type : '')))))),
      !g.ports.length && h('span', { className: 'md-muted' }, '未采到端口'),
      h('div', { className: 'md-port-tags' }, g.ports.map(p => arrayPortChip(h, device, {
        id: p.slotPort, name: p.slotPort, link: observedLink(p.linkStatus), observed: { ...p, collectedAt: device.discovery.collectedAt },
      }))))))
}

export function createDoradoDiscovery(React, request) {
  const h = React.createElement
  return function DoradoDiscovery({ device, model, change, locked, setCollecting, active, goDirect, initialProfileId }) {
    const [options, setOptions] = React.useState(null)
    const [choice, choose] = React.useState(initialProfileId ? [initialProfileId] : null)
    const [error, setError] = React.useState('')
    const [warnings, setWarnings] = React.useState([])
    const [updated, setUpdated] = React.useState(false)
    const [reload, setReload] = React.useState(0)
    const pending = React.useRef(null)
    const address = device.address.trim()
    const saved = device.discovery?.profiles || []
    React.useEffect(() => {
      if (!active) return
      const abort = new AbortController()
      setOptions(null)
      setError('')
      request('/api/pangea-companion/environments', { signal: abort.signal }).then(data => {
        if (abort.signal.aborted) return
        setOptions(data.environments.filter(e => e.array?.ip && !e.array.legacy_alias).map(e => ({
          id: e.id, ip: e.array.ip, label: e.name + ' · ' + e.array.ip + ' · SSH ' + e.array.port,
        })))
      }).catch(e => { if (!abort.signal.aborted) { setOptions([]); setError(e.message) } })
      return () => abort.abort()
    }, [active, reload])
    React.useEffect(() => () => { pending.current?.abort() }, [])
    const all = (options || []).map(p => {
      const ctrl = saved.find(s => s.id === p.id && s.ip === p.ip)?.controller
      return ctrl ? { ...p, label: ctrl + ' 控 · ' + p.label } : p
    })
    const byId = new Map(all.map(p => [p.id, p]))
    const preferred = saved.filter(p => byId.get(p.id)?.ip === p.ip)
    const match = all.filter(p => p.ip === address)
    const defaults = preferred.length ? preferred.map(p => p.id)
      : match.length === 1 ? [match[0].id] : !address && all.length === 1 ? [all[0].id] : []
    const chosen = (choice || defaults).filter(id => byId.has(id))
    const primary = chosen[0]
    const others = all.filter(p => p.id !== primary)
    const missing = choice === null && saved.length > preferred.length && options !== null
    async function collect() {
      if (pending.current || locked || !chosen.length) return
      const abort = new AbortController()
      pending.current = abort
      setCollecting(true)
      setError('')
      setWarnings([])
      try {
        const profiles = chosen.map(id => ({ id, ip: byId.get(id).ip }))
        const result = await scanDorado(request, device, profiles, abort.signal)
        if (abort.signal.aborted) return
        change(result.device)
        setWarnings(result.warnings)
        setUpdated(true)
        choose(null)
      } catch (e) {
        if (!abort.signal.aborted) {
          if (device.discovery && saved.length === chosen.length && preferred.every(p => chosen.includes(p.id)) &&
              preferred.length === saved.length) {
            change({ discovery: { ...device.discovery, failedAt: new Date().toISOString() } })
          }
          setUpdated(false)
          setError(e.message + (device.discovery ? ' 已保留上次采集记录。' : ''))
        }
      } finally {
        pending.current = null
        setCollecting(false)
      }
    }
    const button = (label, onClick, extra = {}) => h('button', { type: 'button', className: 'md-btn', disabled: locked, onClick, ...extra }, label)
    return h('section', { className: 'md-card md-scan', 'aria-label': '自动采集卡件和端口' },
      h('div', { className: 'md-row md-between' }, h('h4', null, '自动采集卡件和端口'),
        h('span', { className: 'md-muted' }, device.discovery ? '上次采集 · ' + new Date(device.discovery.collectedAt).toLocaleString() : '通过阵列 SSH 读取')),
      h('div', { className: 'md-row' },
        h('label', { className: 'md-field' }, '阵列直连配置', h('select', {
          'aria-label': '阵列直连配置', value: primary || '', disabled: locked || !all.length,
          onChange: e => { choose(e.target.value ? [e.target.value] : []); setError('') },
        }, h('option', { value: '' }, !options ? '正在读取连接…' : all.length ? '选择本阵列的管理连接' : '暂无阵列连接'),
        all.map(p => h('option', { key: p.id, value: p.id }, p.label)))),
        goDirect && button('直连配置', goDirect, { className: 'md-btn md-light' }),
        button('重读连接', () => { choose(null); setReload(reload + 1) }, { className: 'md-btn md-light' }),
        pending.current ? button('取消采集', () => pending.current?.abort(), { disabled: false })
          : button(device.discovery ? '重新采集' : '采集卡件和端口', collect,
            { className: 'md-btn md-primary', disabled: locked || !chosen.length || !options })),
      primary && others.length > 0 && h('details', null,
        h('summary', null, '同一阵列的其他控制器 · 已选 ' + chosen.length + ' 个连接'),
        h('div', { className: 'md-muted' }, '每个控制器选择一个 SSH 连接，最多四个。请勿勾选其他阵列。'),
        others.map(p => h('label', { key: p.id, className: 'md-peer' },
          h('input', { type: 'checkbox', 'aria-label': '同时采集 ' + p.label, checked: chosen.includes(p.id),
            disabled: locked || (!chosen.includes(p.id) && chosen.length >= 4),
            onChange: e => choose(e.target.checked ? [...chosen, p.id] : chosen.filter(id => id !== p.id)) }), p.label))),
      options && !all.length && h('div', { className: 'md-muted' }, '在「直连配置」保存阵列 SSH 连接后返回此处，当前编辑内容会保留。'),
      pending.current && h('div', { role: 'status' }, '正在识别控制器、读取卡件和端口状态…'),
      missing && h('div', { className: 'md-scan-warn' }, '部分已保存连接已变更，请核对所选控制器。'),
      device.discovery && scanResult(h, device, updated),
      error && h('div', { className: 'md-alert', role: 'alert' }, error),
      warnings.length > 0 && h('div', { className: 'md-scan-warn' }, warnings.join(' ')),
      unplacedRows(h, device, model, locked, change, setError))
  }
}
