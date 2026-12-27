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
