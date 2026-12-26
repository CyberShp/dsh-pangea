// Shared by the case/batch panel and the direct-risk / fault-injection workspace.
const endpoint = '/api/pangea-companion/environments'
export const verificationEnvironmentsUrl = endpoint + '?include_networks=1'
const labels = { host: '测试主机', array: '存储阵列' }

export function verificationOptions(h, environments, networks, label) {
  const direct = environments.map(env => h('option', { key: env.id, value: env.id }, label(env)))
  if (!networks.length) return direct
  return [
    h('optgroup', { key: 'networks', label: '环境组网' }, networks.map(n =>
      h('option', { key: n.id, value: n.id }, n.name + ' · ' + n.links.length + ' 条接线'))),
    direct.length ? h('optgroup', { key: 'direct', label: '直连配置' }, direct) : null,
  ]
}

export function verificationWiring(h, network) {
  if (!network?.links?.length) return null
  const endpointLabel = end => [end.device, end.port, end.card_model, end.port_id && 'PortId ' + end.port_id,
    end.link_status, end.collected_at && new Date(end.collected_at).toLocaleString()].filter(Boolean).join(' · ')
  return h('details', { style: { margin: '6px 0', overflowWrap: 'anywhere' } },
    h('summary', { style: { cursor: 'pointer' } }, '已保存接线（' + network.links.length + '）'),
    network.links.map(({ a, b }, i) => h('div', { key: i }, endpointLabel(a) + ' ↔ ' + endpointLabel(b))))
}

// Only add a connection for the missing role. The normal EnvironmentStore API
// encrypts it. No SSH data is sent to the device or topology store.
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
      if (!address) {
        const api = '/api/pangea-companion/manual-topology'
        const ip = values.ip.trim()
        if (!ip) throw new Error('请填写设备管理地址。')
        const snapshot = await request(api)
        if (revision !== snapshot.revision) throw new Error('组网已变更，请重新读取。')
        const devices = snapshot.devices.map(d => d.id === device.device_id ? { ...d, address: ip } : d)
        await request(api, { method: 'POST', body: JSON.stringify({ devices, networks: snapshot.networks, revision }) })
      } else {
        const connection = { ...values, ip: address, auth_kind: useKey ? 'key' : 'password' }
        if (!connection.username?.trim() || !(useKey ? connection.key_path?.trim() : connection.password)) {
          throw new Error('请填写 SSH 用户名及密码或私钥路径。')
        }
        await request(endpoint, { method: 'POST', body: JSON.stringify({ name: device.name, [role]: connection }) })
      }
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
      address ? '加密保存到直连配置' : '保存到设备管理'))
}

export function useVerificationNetwork(React, { network, environments, busy, refresh, request, error }) {
  const h = React.createElement
  const [choice, setChoice] = React.useState({})
  React.useEffect(() => { setChoice({}) }, [network?.id])
  if (!network) return { fields: error && h('div', { role: 'alert' }, error) }
  const env = { id: network.id, name: network.name }
  const selected = {}
  const selection = { revision: network.revision }
  const fields = []
  let issue = ''
  for (const role of Object.keys(labels)) {
    const items = network.targets[role]
    if (!items.length) continue
    const item = items.find(i => i.key === choice[role]) || (items.length === 1 ? items[0] : null)
    const profile = option => environments.find(row => row.id === option.profile_id)
    const describe = option => {
      const source = profile(option)
      const ssh = source?.[role]
      return [option.name, option.address || '缺管理地址',
        ssh ? [source.name, ssh.username, ssh.port].filter(Boolean).join(' · ') : option.address ? '缺 SSH 连接' : ''].filter(Boolean).join(' · ')
    }
    fields.push(h('div', { key: role, style: { margin: '5px 0', overflowWrap: 'anywhere' } },
      items.length === 1 ? h('span', null, labels[role] + '　' + describe(item) + '　')
        : h('label', { className: 'pangea-lv-field' }, h('span', null, labels[role]),
          h('select', { 'aria-label': '组网' + labels[role], disabled: Boolean(busy), value: item?.key || '',
            onChange: e => setChoice({ ...choice, [role]: e.target.value }) },
            h('option', { value: '' }, '请选择设备和 SSH 连接'),
            items.map(o => h('option', { key: o.key, value: o.key }, describe(o))))),
      item && !item.profile_id && h(Connection, { key: network.id + item.key + item.address, React, request, role,
        device: item, revision: network.revision, refresh, disabled: Boolean(busy) })))
    if (!item) issue ||= '请选择目标' + labels[role] + '。'
    else if (!profile(item)?.[role]) issue ||= '补齐管理地址和 SSH 连接后即可核验。'
    else {
      selected[role] = item
      selection[role] = item.key
      env[role] = profile(item)[role]
    }
  }
  if (!fields.length) issue = '该组网没有可核验的主机或阵列。'
  if (selected.host && selected.array && (selected.host.paired || selected.array.paired)
      && selected.host.profile_id !== selected.array.profile_id) {
    issue = '主机与阵列请选择同一套双端直连配置，或分别选择独立的单端配置。'
  }
  return {
    env, issue, payload: { network_selection: selection },
    fields: h('div', { className: 'pangea-lv-banner info', 'data-testid': 'verification-network' },
      h('strong', null, '组网 · ' + network.name),
      h('button', { type: 'button', className: 'pangea-lv-link', style: { marginLeft: 12 },
        disabled: Boolean(busy), onClick: refresh }, '重新读取组网'),
      fields, verificationWiring(h, network), issue && h('div', { role: 'status' }, issue)),
  }
}
