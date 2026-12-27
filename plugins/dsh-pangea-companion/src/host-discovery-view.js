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

const roles = { host: '主机', array: '阵列' }
const approval = ({ id, kind, deviceId }) => ({ id, kind, deviceId })

export function createProfileImport(React, request) {
  const h = React.createElement
  return function ProfileImport({ onPick, onCancel, active, locked, migration, onMigrate, onReload, target }) {
    const legacy = useProfiles(React, request, active && !migration)
    const profiles = migration?.entries || legacy.profiles
    const error = migration?.error || legacy.error
    const [filter, setFilter] = React.useState('')
    const [choices, choose] = React.useState({})
    const rows = profiles?.filter(p => (!target || target === p.id) &&
      [p.name, p.ip, p.id, p.account, p.deviceName].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
    const ready = rows?.filter(p => ['create', 'reuse'].includes(p.status)) || []
    const button = (text, onClick, extra = {}) => h('button', {
      type: 'button', className: 'md-btn md-light', onClick, disabled: locked, ...extra,
    }, text)
    function record(p) {
      const key = p.kind + ':' + p.id
      const label = [p.name, p.ip && (p.account ? p.account + '@' : '') + p.ip, p.ip && 'SSH ' + p.port].filter(Boolean).join(' · ')
      if (!p.status) return h('button', { type: 'button', className: 'md-btn', disabled: locked, key,
        onClick: () => onPick(p) }, h('span', { className: 'md-tag' }, roles[p.kind]), p.label)
      const review = p.status === 'review'
      const chosen = review ? choices[key] : p.deviceId
      const existing = ['reuse', 'bound'].includes(p.status)
      const action = p.status === 'bound' ? button('查看设备', () => onPick(p)) :
        p.status === 'blocked' ? null :
        button(review ? '确认选择' : existing ? '确认绑定' : '确认建档',
          () => onMigrate([{ ...approval(p), deviceId: chosen }]), { disabled: locked || !chosen })
      return h('div', { className: 'md-migration-row', key, 'data-status': p.status },
        h('div', { className: 'md-row' }, h('span', { className: 'md-tag' }, roles[p.kind]), h('strong', null, label),
          p.paired && h('small', { className: 'md-muted' }, '保留原组合')),
        h('div', { className: 'md-row md-between' },
          h('span', { className: p.reason ? 'md-migration-warn' : 'md-muted' },
            p.reason || (existing ? '沿用设备 ' : '新建设备 ') + p.deviceName),
          review && h('select', { value: chosen || '', disabled: locked, 'aria-label': '确认归属 ' + p.name + ' ' + roles[p.kind],
            onChange: e => choose({ ...choices, [key]: e.target.value }) },
            h('option', { value: '', disabled: true }, '请选择归属'),
            p.candidates.map(d => h('option', { key: d.id, value: d.id }, '绑定已有设备 · ' + d.name)),
            h('option', { value: p.deviceId }, '单独建档 · ' + p.deviceName)),
          action))
    }
    return h('section', { className: 'md-card md-column md-import', 'aria-label': '待确认连接' },
      h('div', { className: 'md-row md-between' }, h('h4', null, target ? '任务引用的连接' : '已保存的管理连接'),
        h('div', { className: 'md-row' }, onReload && button('重新读取', onReload), button('取消', onCancel))),
      migration && h('span', { className: 'md-muted' }, '确认后只关联设备和原连接，保留原凭据与历史任务。端口需另行采集，接线由组网维护。'),
      error ? h('div', { className: 'md-alert', role: 'alert' }, error) :
        !rows ? h('span', { role: 'status' }, '正在读取连接…') :
        !profiles.length ? h('span', { className: 'md-muted' }, '暂无连接，可添加设备并填写 SSH 登录信息。') :
        h(React.Fragment, null,
          !target && profiles.length > 5 && h('input', { type: 'search', placeholder: '搜索连接、设备名称、账号或地址',
            'aria-label': '搜索管理连接', value: filter, onChange: e => setFilter(e.target.value) }),
          ready.length > 1 && button('确认无冲突连接（' + ready.length + '）', () => onMigrate(ready.map(approval)),
            { className: 'md-btn md-use' }),
          h('div', { className: 'md-import-rows' },
            !rows.length && h('span', { className: 'md-muted' }, target ? '未找到指定连接，请核对任务中的原始记录。' : '没有匹配的连接'),
            rows.map(record))))
  }
}
