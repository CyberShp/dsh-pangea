import { manualSwitchPorts, scanSwitch } from './switch-discovery.js'
import { endpointLabel, slotNames } from './manual-slots.js'

const url = '/api/pangea-companion/environments'
const css = `
  .mt-devices .sw-pane { gap:14px; container:sw / inline-size }
  .sw-pane .sw-head { background:#f2f6fa; color:#526779; border-radius:6px; font-weight:600 }
  .sw-pane .sw-mode { background:#edf2f6; padding:3px; border-radius:8px; display:flex; gap:3px }
  .sw-pane .sw-mode .md-btn { flex:1; border:0; background:transparent; white-space:normal }
  .sw-pane .sw-mode [aria-pressed=true].md-btn { background:#fff; color:#046c67; box-shadow:0 1px 4px #142e481e; font-weight:650 }
  .mt-devices .sw-form { padding:14px; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; background:#f6f9fb; border:1px solid #dfe8ef; border-radius:9px }
  .sw-form .md-row,.sw-form .sw-wide { grid-column:1/-1 }
  .sw-pane .sw-fields { display:flex; flex-wrap:wrap; gap:8px; align-items:end }
  .sw-pane .sw-fields .md-field { flex:1 1 180px }
  .sw-pane .sw-list { overflow:auto; max-height:46vh; min-height:90px }
  .sw-pane .sw-slot { padding:5px 8px; background:#f4f7f9; color:#526779; font-size:12px; font-weight:600 }
  .sw-pane .sw-record { display:grid; grid-template-columns:minmax(90px,1fr) 66px minmax(100px,2fr); gap:8px; align-items:center; border-bottom:1px solid #e6ecf0; padding:10px 3px; font-size:13px; overflow-wrap:anywhere }
  .sw-pane .sw-record small { display:block; font-size:12px; color:#546d82 }
  .sw-pane .sw-record span[data-state=up] { color:#12754f }
  .sw-pane .sw-record span[data-state=down] { color:#ae322d }
  .sw-pane .sw-record summary { cursor:pointer; color:#466378 }
  .sw-pane .sw-record em { font-style:normal; font-weight:600 }
  .mt-devices .sw-help { padding:10px 12px; background:#f0f7f7; border-radius:8px; color:#21615e; font-size:13px; line-height:1.7 }
  .mt-devices .sw-peers { margin-top:14px; padding:12px 16px }
  .mt-devices .sw-peers summary { cursor:pointer; font-weight:550; font-size:13px }
  .mt-devices .sw-peers>div { margin-top:11px }
  .mt-devices .sw-peers label { flex:1 1 170px; min-width:0 }
  @container sw (max-width:400px) {
    .sw-pane .sw-record { grid-template-columns:1fr auto }
    .sw-pane .sw-record.sw-head { display:none }
    .sw-pane .sw-record>div { grid-column:1/-1 }
    .mt-devices .sw-form { grid-template-columns:minmax(0,1fr) }
  }
`

// Supplement the permanent MAC or the physical port ID when a device
// does not expose it. These edits never become SSH observations.
export function createPeerEditor(React) {
  const h = React.createElement
  return function PeerEditor({ device, locked, change }) {
    const [id, setId] = React.useState('')
    const slots = slotNames(device)
    const ports = device.ports.filter(p => !p.hostObserved?.wwpn)
    const port = ports.find(p => p.id === id) || ports[0]
    if (!port) return null
    const update = key => e => change({ ports: device.ports.map(p => p === port ? { ...port, [key]: e.target.value } : p) })
    const mac = port.hostObserved?.permanentMac || port.observed?.mac
    const input = (key, label, placeholder) => h('label', { className: 'md-field' }, label, h('input', {
      'aria-label': label, value: port[key] || '', disabled: locked, maxLength: key === 'peerMac' ? 17 : 255, placeholder, onChange: update(key),
    }))
    return h('details', { className: 'md-card sw-peers' },
      h('summary', null, '接线识别 · 补录物理口标识'),
      h('div', { className: 'md-muted' }, '优先使用设备采集结果。缺少标识时可填写该物理口的 MAC 或它对外通告的 LLDP Port ID。'),
      h('div', { className: 'md-row' },
        h('label', { className: 'md-field' }, '物理口', h('select', { value: port.id, 'aria-label': '补录标识的物理口', disabled: locked, onChange: e => setId(e.target.value) },
          ports.map(p => h('option', { key: p.id, value: p.id }, endpointLabel(p, slots.get(p.id)) + (p.peerMac || p.peerPortId ? ' · 已补录' : ''))))),
        input('peerMac', '物理 MAC', mac || '00:11:22:33:44:55'), input('peerPortId', 'LLDP Port ID', '如 ens2f0 或 A.IOM0.P0')),
      mac && h('div', { className: 'md-muted' }, '端口记录中的 MAC　' + mac))
  }
}

export function createSwitchDiscovery(React, request) {
  const h = React.createElement
  return function SwitchDiscovery({ device, locked, active, change, setCollecting, manual, discardDefaults, onMode, onScan }) {
    const bound = device.switchDiscovery
    const [auto, setAuto] = React.useState(Boolean(bound))
    const [profiles, setProfiles] = React.useState(null)
    const [selected, select] = React.useState(bound?.profile.id || '')
    const [form, setForm] = React.useState(null)
    const [error, setError] = React.useState('')
    const [working, setWorking] = React.useState('')
    const [remove, setRemove] = React.useState(false)
    const [search, setSearch] = React.useState('')
    const control = React.useRef(null)
    const chosen = profiles?.find(p => p.id === selected)
    const current = chosen && chosen.id === bound?.profile.id && chosen.switch.ip === bound.profile.ip
    React.useEffect(() => {
      onMode(auto && (!current || !!form))
      return () => onMode(false)
    }, [auto, current, !!form])
    React.useEffect(() => {
      if (!auto || !active || profiles) return
      const abort = new AbortController()
      request(url + '?switch_profiles=1', { signal: abort.signal }).then(data => {
        if (abort.signal.aborted) return
        if (!Array.isArray(data.profiles)) throw new Error('未能读取交换机连接。')
        setProfiles(data.profiles)
        const same = data.profiles.find(p => p.switch.ip === device.address)
        if (!selected) select(same?.id || data.profiles[0]?.id || '')
      }).catch(e => { if (!abort.signal.aborted) setError(e.message) })
      return () => abort.abort()
    }, [auto, active, profiles])
    React.useEffect(() => () => {
      if (control.current) { control.current.abort(); control.current = null; setCollecting(false) }
    }, [])
    const button = (text, click, style = '', props = {}) => h('button', {
      type: 'button', className: 'md-btn ' + style, disabled: locked, onClick: click, ...props,
    }, text)
    const field = (label, child) => h('label', { className: 'md-field' }, label, child)
    function mode(next) {
      if (auto === next) return
      if (!next && bound) change({ ports: manualSwitchPorts(device.ports), switchDiscovery: undefined })
      setAuto(next); setForm(null); setRemove(false); setError('')
    }
    async function run(label, job) {
      if (control.current || locked) return
      const abort = new AbortController()
      control.current = abort
      setWorking(label); setCollecting(true); setError('')
      try { await job(abort.signal) }
      catch (e) { if (!abort.signal.aborted) setError(e.message) }
      finally {
        if (control.current === abort) { control.current = null; setWorking(''); setCollecting(false) }
      }
    }
    const post = (payload, signal) => request(url, { method: 'POST', body: JSON.stringify(payload), signal })
    function edit(p) {
      setError(''); setRemove(false)
      setForm({ id: p?.id, name: p?.name || device.name, ip: p?.switch.ip || device.address,
        port: p?.switch.port || 22, username: p?.switch.username || '', auth_kind: p?.switch.auth_kind || 'password',
        key_path: p?.switch.key_path || '', password: '', passphrase: '' })
    }
    const save = () => run('正在保存连接…', async signal => {
      const { id, name, ip, port, username, auth_kind, password, key_path, passphrase } = form
      if (!ip.trim() || !username.trim() || !name.trim()) throw new Error('请填写连接名称、管理地址和用户名。')
      const { profile } = await post({ action: 'save_switch_profile', id, name: name.trim(),
        switch: { ip: ip.trim(), port: Number(port), username: username.trim(), auth_kind,
          ...(auth_kind === 'key' ? { key_path, passphrase } : { password }) } }, signal)
      if (signal.aborted) return
      setProfiles([...profiles.filter(p => p.id !== profile.id), profile])
      select(profile.id); setForm(null)
    })
    const drop = () => run('正在删除连接…', async signal => {
      await post({ action: 'delete_switch_profile', id: chosen.id }, signal)
      if (signal.aborted) return
      setProfiles(profiles.filter(p => p.id !== chosen.id))
      select(''); setRemove(false)
    })
    const scan = () => run('正在读取物理口、LLDP 与动态 MAC…', async signal => {
      const source = discardDefaults ? { ...device, ports: [] } : device
      let result
      try {
        result = await scanSwitch(request, source, { id: chosen.id, ip: chosen.switch.ip }, signal)
      } catch (error) {
        if (current && !signal.aborted) change({ switchDiscovery: { ...bound, failedAt: new Date().toISOString() } })
        throw error
      }
      if (!signal.aborted) {
        onScan()
        change({ ...result.device, name: device.name.trim() || chosen.name, model: device.model.trim() || '华为以太网交换机' })
      }
    })
    function editor() {
      const input = (key, title, type = 'text', placeholder = '') => field(title, h('input', {
        value: form[key], type, placeholder, 'aria-label': title, disabled: locked, autoComplete: type === 'password' ? 'new-password' : 'off',
        onChange: e => setForm({ ...form, [key]: e.target.value }),
      }))
      return h('div', { className: 'sw-form', onKeyDown: e => { if (e.key === 'Enter') e.preventDefault() } },
        input('name', '连接名称'), input('ip', '交换机管理地址'), input('port', 'SSH 端口', 'number'), input('username', 'SSH 用户名'),
        field('认证方式', h('select', { value: form.auth_kind, disabled: locked, onChange: e => setForm({ ...form, auth_kind: e.target.value }) },
          h('option', { value: 'password' }, '密码'), h('option', { value: 'key' }, '私钥'))),
        form.auth_kind === 'key' ? h(React.Fragment, null, input('key_path', '私钥文件路径'),
          input('passphrase', '私钥口令', 'password', form.id ? '留空沿用原口令' : '可选')) :
          input('password', 'SSH 密码', 'password', form.id ? '留空沿用原密码' : ''),
        h('div', { className: 'md-row' }, button('保存连接', save, 'md-use'),
          button('取消编辑', () => { setForm(null); setError('') }, 'md-light')))
    }
    const fresh = p => bound && !bound.failedAt && p.switchObserved?.collectedAt === bound.collectedAt ? p.switchObserved : null
    const entries = device.ports.filter(p => {
      const row = fresh(p)
      return [p.name, row?.link || 'unknown 未知', ...(row?.neighbors.flatMap(n => [n.systemName, n.portId, n.chassisId]) || []),
        ...(row?.macs || [])].join(' ').toLowerCase().includes(search.trim().toLowerCase())
    })
    const slot = p => p?.name.match(/^(.+)\/\d+(?::\d+)?$/)?.[1]
    const result = bound && h(React.Fragment, null,
      h('div', { className: 'md-row md-between' },
        h('h4', null, '物理端口 · ' + device.ports.length),
        h('small', { className: 'md-muted' }, bound.profile.ip + ' · ' + new Date(bound.collectedAt).toLocaleString('zh-CN', { hour12: false }))),
      bound.local && h('small', { className: 'md-muted' }, ['本机 LLDP', bound.local.systemName, bound.local.chassisId].filter(Boolean).join(' · ')),
      bound.failedAt && h('div', { className: 'md-scan-warn' }, '上次刷新失败，请重新采集。'),
      bound.warnings?.length > 0 && h('div', { className: 'md-scan-warn' }, bound.warnings.join(' ')),
      h('input', { type: 'search', placeholder: '筛选端口、状态、邻居或 MAC', 'aria-label': '筛选交换机端口', value: search, onChange: e => setSearch(e.target.value) }),
      h('div', { className: 'sw-list' },
        h('div', { className: 'sw-record sw-head' }, h('span', null, '交换机端口'), h('span', null, 'PHY'), h('div', null, 'LLDP 邻居 / 动态 MAC')),
        entries.map((p, i) => {
        const obs = fresh(p)
        const link = obs?.link || 'unknown'
        const group = slot(p)
        return h(React.Fragment, { key: p.id },
          group && group !== slot(entries[i - 1]) && h('div', { className: 'sw-slot' }, '槽位 ' + group),
          h('div', { className: 'sw-record' }, h('em', null, p.name, obs?.localPortId && obs.localPortId !== p.name && h('small', null, 'Port ID ' + obs.localPortId)),
          h('span', { 'data-state': link }, link === 'unknown' ? '未知' : link === 'up' ? '● Up' : '– Down'),
          h('div', null, !obs ? '本次未采到' : h(React.Fragment, null,
            obs.neighbors.map((n, i) => h('span', { key: i }, n.systemName || n.chassisId || 'LLDP 邻居', h('small', null, n.portId || n.portDescription || '对端口未知'))),
            !obs.neighbors.length && !obs.macs.length && h('small', null, '未发现邻居'),
            obs.macs.length > 0 && h('details', null, h('summary', null, '动态 MAC · ' + obs.macs.length), obs.macs.map(m => h('small', { key: m }, m)))))))
      }), !entries.length && h('span', { className: 'md-muted' }, '没有匹配的端口')))
    return h('div', { className: 'md-column' },
      h('div', { className: 'md-card md-column sw-pane' },
        h('div', { className: 'md-row md-between' }, h('h4', null, '交换机端口'), auto && h('span', { className: 'md-tag' }, '华为 · VRP')),
        h('div', { className: 'sw-mode' }, button('手动维护', () => mode(false), '', { 'aria-pressed': !auto }),
          button('SSH 自动采集', () => mode(true), '', { 'aria-pressed': auto })),
        auto ? h(React.Fragment, null,
          h('div', { className: 'sw-fields' },
            field('交换机 SSH 连接', h('select', { value: selected, disabled: locked || !!form, 'aria-label': '交换机 SSH 连接',
              onChange: e => { select(e.target.value); setError(''); setRemove(false) } },
            h('option', { value: '' }, profiles ? '选择连接' : '正在读取…'), profiles?.map(p =>
              h('option', { key: p.id, value: p.id }, p.name + ' · ' + p.switch.ip)))),
            !form && button('新增连接', () => edit(), '', { disabled: locked || !profiles }),
            chosen && !form && button(current ? '重新采集' : '采集端口', scan, 'md-primary')),
          form ? editor() : chosen && h('div', { className: 'md-row' },
            h('span', { className: 'md-muted' }, chosen.switch.username + ' · SSH ' + chosen.switch.port),
            button('编辑连接', () => edit(chosen), 'md-light'),
            button(remove ? '确认删除连接' : '删除连接', () => remove ? drop() : setRemove(true), 'md-light md-danger'),
            remove && button('取消删除', () => setRemove(false), 'md-light')),
          (!current || form) && h('div', { className: 'sw-help' }, '选择连接并采集后保存设备。采集只读，不更改交换机配置。'),
          working && h('div', { role: 'status', className: 'md-muted' }, working),
          error && h('div', { role: 'alert', className: 'md-alert' }, error),
          result) : h('span', { className: 'md-muted' }, '手动添加端口与 Link 状态。切换为手动后会保留端口和已有接线，采集状态重置为未知。')),
      !auto && manual())
  }
}

export const switchEditorCss = css
