import { hostScanSummary, manualHostPorts, scanHost } from './host-discovery.js'

const url = '/api/pangea-companion/environments'

// Fetch only after an explicit action. Opening the offline device editor or
// using manual wiring never depends on the availability of SSH profiles.
function useProfiles(React, request, enabled) {
  const [data, setData] = React.useState({})
  React.useEffect(() => {
    if (!enabled) return
    const stop = new AbortController()
    setData({})
    request(url, { signal: stop.signal }).then(({ environments }) => {
      const profiles = environments.flatMap(env => ['host', 'array'].flatMap(kind => {
        const ep = env[kind]
        if (!ep?.ip || ep.legacy_alias) return []
        return [{ id: env.id, name: env.name, kind, ip: ep.ip, model: ep.device_series,
          label: [env.name, ep.ip, 'SSH ' + ep.port].join(' · ') }]
      }))
      if (!stop.signal.aborted) setData({ profiles })
    }).catch(e => { if (!stop.signal.aborted) setData({ error: e.message }) })
    return () => stop.abort()
  }, [enabled])
  return data
}

export function createProfileImport(React, request) {
  const h = React.createElement
  return function ProfileImport({ onPick, onCancel, goDirect, active, locked }) {
    const { profiles, error } = useProfiles(React, request, active)
    const [filter, setFilter] = React.useState('')
    const rows = profiles?.filter(p => p.label.toLowerCase().includes(filter.trim().toLowerCase()))
    const button = (text, onClick) => h('button', { type: 'button', className: 'md-btn md-light', onClick, disabled: locked }, text)
    return h('section', { className: 'md-card md-column md-import', 'aria-label': '从直连导入' },
      h('div', { className: 'md-row md-between' },
        h('h4', null, '选择已保存的连接'),
        h('div', { className: 'md-row' }, goDirect && button('直连配置', goDirect), button('取消', onCancel))),
      error ? h('div', { className: 'md-alert', role: 'alert' }, error) :
        !rows ? h('span', { role: 'status' }, '正在读取连接…') :
        !profiles.length ? h('span', { className: 'md-muted' }, '请先在直连配置中保存主机或阵列连接。') :
        h(React.Fragment, null,
          profiles.length > 5 && h('input', { type: 'search', placeholder: '搜索连接名称或地址', 'aria-label': '搜索直连配置',
            value: filter, onChange: e => setFilter(e.target.value) }),
          h('div', { className: 'md-import-rows' },
            !rows.length && h('span', { className: 'md-muted' }, '没有匹配的连接'),
            rows.map(p => h('button', { type: 'button', className: 'md-btn', disabled: locked, key: p.kind + p.id,
              onClick: () => onPick(p) }, h('span', { className: 'md-tag' }, p.kind === 'host' ? '主机' : '阵列'), p.label)))))
  }
}

export function createHostDiscovery(React, request) {
  const h = React.createElement
  return function HostDiscovery({ device, active, initialProfileId, locked, change, setCollecting, goDirect, discardDefaults }) {
    const [show, setShow] = React.useState(Boolean(initialProfileId || device.hostDiscovery))
    const [selected, setSelected] = React.useState(initialProfileId || '')
    const [message, setMessage] = React.useState('')
    const pending = React.useRef(null)
    const { profiles, error } = useProfiles(React, request, active && show)
    React.useEffect(() => () => pending.current?.abort(), [])
    const button = (text, onClick, attrs) => h('button', { type: 'button', className: 'md-btn md-light', disabled: locked, onClick, ...attrs }, text)
    if (!show) return button('通过 SSH 采集主机信息', () => setShow(true), { className: 'md-btn md-use' })
    const hosts = profiles?.filter(p => p.kind === 'host') || []
    const address = device.address.trim()
    const matches = hosts.filter(p => !address || p.ip === address)
    const saved = device.hostDiscovery?.profile
    const current = selected || saved?.id
    const profile = current ? hosts.find(p => p.id === current) : matches.length === 1 ? matches[0] : null
    async function collect() {
      if (!profile || locked || pending.current) return
      const abort = new AbortController()
      pending.current = abort
      setMessage('')
      setCollecting(true)
      try {
        const base = discardDefaults ? { ...device, ports: [] } : device
        const result = await scanHost(request, base, profile, abort.signal)
        if (abort.signal.aborted) return
        change({ ...result.device, name: result.device.name.trim() || profile.name?.slice(0, 96) || profile.ip })
        setMessage(result.warnings.join(' '))
      } catch (e) {
        if (!abort.signal.aborted) {
          if (saved?.id === profile.id && saved.ip === profile.ip) {
            change({ hostDiscovery: { ...device.hostDiscovery, failedAt: new Date().toISOString() } })
          }
          setMessage(e.message)
        }
      } finally {
        pending.current = null
        setCollecting(false)
      }
    }
    return h('section', { className: 'md-column md-host-scan', 'aria-label': '主机信息采集' },
      h('label', { className: 'md-field' }, '主机直连配置',
        h('select', { disabled: locked || !hosts.length, value: profile?.id || '', 'aria-label': '主机直连配置',
          onChange: e => { setSelected(e.target.value); setMessage('') } },
          h('option', { value: '', disabled: true }, !profiles && !error ? '正在读取连接…' : hosts.length ? '请选择连接' : '暂无主机连接'),
          hosts.map(p => h('option', { value: p.id, key: p.id }, p.label)))),
      h('div', { className: 'md-row' },
        pending.current ? button('取消采集', () => pending.current?.abort(), { disabled: false }) :
          button(device.hostDiscovery ? '重新采集主机信息' : '采集主机信息', collect, { disabled: locked || !profile, className: 'md-btn md-use' }),
        goDirect && button('直连配置', goDirect)),
      device.hostDiscovery && h('div', { className: 'md-muted md-scan-log' },
        h('span', null, device.hostDiscovery.failedAt ? '采集失败 · 端口状态未知' : hostScanSummary(device)),
        h('time', { dateTime: device.hostDiscovery.collectedAt }, '上次采集 · ' +
          new Date(device.hostDiscovery.collectedAt).toLocaleString('zh-CN', { hour12: false })),
        button('转为手动端口', () => {
          change({ ports: manualHostPorts(device.ports), hostDiscovery: undefined })
          setMessage('')
          setShow(false)
        }, { title: '保留端口、名称和接线，清除主机采集状态与绑定' })),
      pending.current && h('div', { className: 'md-muted', role: 'status' }, '正在读取机型、卡件和网口…'),
      (error || message) && h('div', { className: 'md-scan-warn', role: 'alert' }, error || message))
  }
}
