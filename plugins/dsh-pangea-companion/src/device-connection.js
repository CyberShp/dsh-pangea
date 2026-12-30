import { waitMark } from './verification-motion.js'
const url = '/api/pangea-companion/environments'
const css = `
  .mt-devices .dc-editor { display:grid; gap:10px; min-width:0; container:connection / inline-size }
  .dc-editor .dc-row { display:grid; min-width:0; gap:10px; border-top:1px solid var(--pangea-line,#dce2ed); padding-top:12px }
  .dc-editor .dc-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px }
  .dc-editor .dc-wide,.dc-editor .dc-check { grid-column:1/-1 }
  .dc-editor .dc-check { display:flex; gap:7px; align-items:center; font-size:13px }
  .dc-editor .dc-mode { display:flex; gap:3px; padding:3px; border-radius:8px; background:#edf2f6 }
  .dc-editor .dc-mode .md-btn { flex:1; border:0; background:transparent; white-space:normal }
  .dc-editor .dc-mode .md-btn[aria-pressed=true] { background:white; color:var(--pangea-link,#075fd4); box-shadow:0 1px 4px #142e481c }
  .dc-editor details { padding:9px 12px; background:var(--pangea-canvas,#f2f4f9); border-radius:8px; color:#334e64; font-size:13px }
  .dc-editor summary { cursor:pointer; font-weight:600 }
  .dc-editor details .dc-grid { margin-top:8px }
  .dc-editor .dc-note { color:#875210; font-size:12px; line-height:1.6 }
  .dc-editor .dc-ok { color:#09654d; font-size:13px }
  @container connection (max-width:340px) { .dc-editor .dc-grid { grid-template-columns:minmax(0,1fr) } }
`

function startingIds(device, initialProfileId) {
  if (initialProfileId) return [initialProfileId]
  if (device.connectionIds) return device.connectionIds
  const scan = device.hostDiscovery || device.discovery || device.switchDiscovery
  return (scan?.profiles || [scan?.profile]).filter(p => p?.id).map(p => p.id)
}

function newRow(device, first = true) {
  const id = (device.kind === 'switch' ? 'sw-' : 'env-') + globalThis.crypto.randomUUID()
  return { id, create: true, name: '', endpoint: {
    ip: first ? device.address || '' : '', port: 22, username: '', auth_kind: 'password',
  } }
}

// Only copy displayable fields. Existing credentials remain in their original
// store and never enter the editor, even when reusing an old two-role record.
function connectionList(data, kind) {
  const list = kind === 'switch' ? data.profiles : data.environments
  if (!Array.isArray(list)) throw new Error('连接列表格式有误')
  return list.filter(item => item[kind]?.ip && !item[kind].legacy_alias).map(item => {
    const endpoint = item[kind]
    const { ip, port = 22, username = '', auth_kind = 'password', key_path = '', has_password,
      has_passphrase, device_series, default_workdir, default_process, default_log_paths,
      protected: protection, test_resources, probe_tools } = endpoint
    return { id: item.id, name: item.name, updated_at: item.updated_at, paired: !!(item.host && item.array),
      firmware_version: item.firmware_version, endpoint: {
        ip, port, username, auth_kind, key_path, has_password, has_passphrase, device_series, default_workdir,
        default_process, default_log_paths, protected: protection, test_resources, probe_tools,
      } }
  })
}

const listOf = value => (Array.isArray(value) ? value : (value || '').split(/[,，\n]/)).map(s => s.trim()).filter(Boolean)
const inputText = value => Array.isArray(value) ? value.join(', ') : value ?? ''
const protectionFields = { mgmt_ips: '受保护管理 IP', mgmt_nics: '受保护管理网口', boot_disks: '系统盘' }
const resourceFields = { port_slots: '可用槽位或逻辑端口', data_ips: '测试业务 IP', data_nics: '测试网口',
  block_devices: '测试块设备', processes: '测试进程', paths: '测试路径' }

function settings(ep, kind) {
  if (kind === 'switch') return {}
  const normalize = (object, fields, flag) => ({
    ...Object.fromEntries(Object.keys(fields).map(key => [key, listOf(object[key])])),
    [flag]: object[flag] === true,
  })
  return {
    ...(ep.device_series !== undefined && { device_series: ep.device_series }),
    ...(kind === 'host' ? { default_workdir: ep.default_workdir?.trim() || '' }
      : { default_process: ep.default_process?.trim() || '', default_log_paths: listOf(ep.default_log_paths) }),
    probe_tools: listOf(ep.probe_tools),
    ...(ep.protected && { protected: normalize(ep.protected, protectionFields, 'strict_isolation') }),
    ...(ep.test_resources && { test_resources: normalize(ep.test_resources, resourceFields, 'allow_reboot') }),
  }
}

function resolveRow(row, saved, kind) {
  const form = row.endpoint ? row : saved
  if (!form) return { id: row.id, error: '原连接不可用，请重新选择或新建连接。' }
  const ep = form.endpoint
  const ip = ep.ip.trim(), username = ep.username.trim(), port = Number(ep.port)
  const name = form.name.trim() || (row.create ? ip : '')
  const original = saved?.endpoint
  const moved = !!original && (original.ip !== ip || Number(original.port) !== port)
  const same = !moved && original && original.username === username
  const keepPassword = same && original.auth_kind === 'password' && original.has_password
  const key = ep.auth_kind === 'key'
  const keepPassphrase = same && original.auth_kind === 'key' && ep.key_path?.trim() === original.key_path && original.has_passphrase
  let error = ''
  if (!ip || /[\s/@?#\\]/.test(ip)) error = '请填写管理 IP 或主机名。'
  else if (!Number.isInteger(port) || port < 1 || port > 65535) error = 'SSH 端口应在 1 到 65535 之间。'
  else if (!name) error = '请填写连接名称。'
  else if (!username) error = '请填写用户名。'
  else if (key && !ep.key_path?.trim()) error = '请填写私钥路径。'
  else if (!key && row.endpoint && !ep.password && !keepPassword) error = '请填写 SSH 密码。'
  const profile = { id: row.id, name, ip }
  if (!row.endpoint) return { id: row.id, profile, form, error, keepPassword, keepPassphrase }
  const endpoint = { ip, port, username, auth_kind: ep.auth_kind,
    ...(key ? { key_path: ep.key_path?.trim() || '', ...(ep.passphrase && { passphrase: ep.passphrase }),
      ...(original?.has_passphrase && !keepPassphrase && { keep_passphrase: false }) }
      : ep.password ? { password: ep.password } : {}),
    ...(!moved && settings(ep, kind)) }
  const draft = { kind, id: row.id, name, endpoint, create: !!row.create,
    ...(form.updated_at && { updated_at: form.updated_at }),
    ...(!moved && kind === 'array' && form.firmware_version !== undefined && { firmware_version: form.firmware_version.trim() }) }
  return { id: row.id, profile, form, draft, error, keepPassword, keepPassphrase, moved }
}

// The parent owns the save action. The device receives only connectionIds.
// Drafts are transient siblings of the device at test, scan and save time.
export function createDeviceConnection(React, request) {
  const h = React.createElement
  return function DeviceConnection({ device, value, onChange, disabled, initialProfileId, active = true }) {
    const kind = device.kind
    const array = kind === 'array'
    const [editor, setEditor] = React.useState(() => {
      const ids = value?.connectionIds || startingIds(device, initialProfileId)
      const rows = ids.map(id => value?.connectionDrafts?.find(d => d.id === id) || { id })
      return { rows, revision: value?.revision || 0 }
    })
    const [catalog, setCatalog] = React.useState(null)
    const [testing, setTesting] = React.useState('')
    const [results, setResults] = React.useState({})
    const pending = React.useRef(null)
    const { rows, revision } = editor
    const collect = rows.length > 0
    const locked = disabled || !!testing
    React.useEffect(() => {
      if (!active || !collect || catalog) return
      const controller = new AbortController()
      const path = url + (kind === 'switch' ? '?switch_profiles=1' : '')
      request(path, { signal: controller.signal }).then(data => {
        if (!controller.signal.aborted) setCatalog({ list: connectionList(data, kind) })
      }).catch(() => {
        if (!controller.signal.aborted) setCatalog({ error: '无法读取已有连接，可重试或新建连接。' })
      })
      return () => controller.abort()
    }, [kind, active, collect, catalog])
    React.useEffect(() => {
      if (!active) setTesting('')
      return () => { pending.current?.abort(); pending.current = null }
    }, [active, kind])
    const entries = React.useMemo(() => rows.map(row =>
      resolveRow(row, catalog?.list?.find(p => p.id === row.id), kind)), [rows, catalog, kind])
    const issue = item => !item.form && !catalog ? '正在读取已有连接…' : item.error
    React.useEffect(() => {
      const invalid = entries.find(entry => issue(entry))
      const error = invalid ? issue(invalid) : ''
      onChange({ mode: collect ? 'collect' : 'manual', connectionIds: rows.map(row => row.id),
        connectionDrafts: entries.flatMap(entry => entry.draft || []),
        profiles: entries.flatMap(entry => entry.profile || []), dirty: revision > 0, revision, error, testing: !!testing })
    }, [entries, testing])

    function change(next, changedId) {
      setResults(previous => Object.fromEntries(Object.entries(previous)
        .filter(([id]) => id !== changedId && next.some(r => r.id === id))))
      setEditor({ rows: next, revision: revision + 1 })
    }
    function mode(auto) {
      if (auto === collect) return
      const ids = startingIds(device, initialProfileId)
      change(!auto ? [] : ids.length ? ids.map(id => ({ id })) : [newRow(device)])
    }
    async function test(item) {
      if (locked || item.error || pending.current) return
      const controller = new AbortController()
      pending.current = controller
      setTesting(item.id)
      let ok = false
      const keyError = '无法读取本机 SSH 私钥，请检查路径和文件权限'
      try {
        const reply = await request(url, { method: 'POST', signal: controller.signal,
          body: JSON.stringify({ action: 'test_device_connection', kind, id: item.id,
            connectionDrafts: item.draft ? [item.draft] : [] }) })
        ok = reply?.error === keyError ? keyError : reply?.status === 'ok' && reply.result?.connected === true
      } catch (error) {
        if (error?.message === keyError) ok = keyError
        // A remote SSH error can echo user input. Never render raw output here.
      } finally {
        if (pending.current === controller) {
          pending.current = null
          setTesting('')
          setResults(previous => ({ ...previous, [item.id]: ok }))
        }
      }
    }
    const button = (label, onClick, attrs = {}) => h('button', {
      type: 'button', className: 'md-btn', 'aria-label': label, disabled: locked, onClick, ...attrs,
    }, label)
    function rowView(item, index) {
      const { id, form } = item
      const suffix = array ? ' ' + (index + 1) : ''
      const ep = form?.endpoint
      const edit = next => change(rows.map((row, i) => i === index ? next : row), id)
      const set = patch => edit({ ...form, ...patch })
      const update = (key, next) => {
        const clear = ['ip', 'username', 'port', 'auth_kind', 'key_path'].includes(key)
        set({ endpoint: { ...ep, ...(clear && { password: '', passphrase: '' }), [key]: next } })
      }
      const field = (label, content, wide = false) => h('label', { key: label, className: 'md-field' + (wide ? ' dc-wide' : '') }, label, content)
      const input = (label, key, options = {}, object = '') => {
        const record = object ? ep[object] || {} : ep
        return field(label, h('input', { 'aria-label': label + suffix, disabled: locked, autoComplete: 'off',
          value: inputText(record[key]), onChange: e => object ? update(object, { ...record, [key]: e.target.value })
            : update(key, e.target.value), ...options }))
      }
      const flag = (label, object, key) => h('label', { className: 'dc-check' }, h('input', {
        type: 'checkbox', checked: !!ep[object]?.[key], disabled: locked, 'aria-label': label + suffix,
        onChange: e => update(object, { ...ep[object], [key]: e.target.checked }),
      }), label)
      function verification() {
        return h('details', null, h('summary', null, '核验设置'),
          h('div', { className: 'dc-grid' },
            h('small', { className: 'md-muted dc-wide' }, '多个条目用逗号分隔。请先核对管理口、系统盘和允许使用的测试资源。'),
            field('设备系列', h('select', { 'aria-label': '设备系列' + suffix, disabled: locked,
              value: ep.device_series || '', onChange: e => update('device_series', e.target.value) },
              h('option', { value: '' }, '未指定'), ['2288H', 'TaiShan', 'DP', 'OceanStor'].map(id =>
                h('option', { key: id, value: id }, id)))),
            array ? h(React.Fragment, null,
              input('阵列固件版本', 'firmware_version', { value: form.firmware_version || '', onChange: e => set({ firmware_version: e.target.value }) }),
              input('默认进程', 'default_process'), input('日志路径', 'default_log_paths'))
              : input('默认工作目录', 'default_workdir'),
            input('附加探测工具', 'probe_tools'),
            h('strong', { className: 'dc-wide' }, '管理口与系统盘保护'),
            Object.entries(protectionFields).map(([key, label]) => input(label, key, {}, 'protected')),
            flag('严格隔离，仅允许使用指定的测试资源', 'protected', 'strict_isolation'),
            h('strong', { className: 'dc-wide' }, '可测试资源'),
            Object.entries(resourceFields).map(([key, label]) => input(label, key, {}, 'test_resources')),
            flag('允许核验重启设备（会中断业务）', 'test_resources', 'allow_reboot')))
      }
      const current = catalog?.list?.find(p => p.id === id)
      const secret = { type: 'password', autoComplete: 'new-password' }
      return h('div', { className: 'dc-row', key: id, 'data-connection-row': index + 1 },
        h('div', { className: 'md-row md-between' }, h('strong', null, array ? '控制器连接' + suffix : '管理连接'),
          array && rows.length > 1 && button('移除', () => change(rows.filter(row => row.id !== id)), { 'aria-label': '移除连接' + suffix })),
        field('选择连接', h('select', { 'aria-label': '选择连接' + suffix, value: form?.create ? '' : id, disabled: locked,
          onChange: e => edit(e.target.value ? { id: e.target.value } : newRow(device, index === 0)) },
        h('option', { value: '' }, '新建连接'),
        !form?.create && !current && h('option', { value: id, disabled: true }, catalog ? '原连接不可用' : '正在读取…'),
        catalog?.list?.map(p => h('option', { value: p.id, key: p.id, disabled: p.id !== id && rows.some(row => row.id === p.id) },
          [p.name, p.endpoint.username + '@' + p.endpoint.ip, 'SSH ' + p.endpoint.port].join(' · '))))),
        form && h(React.Fragment, null,
          form.paired && h('small', { className: 'dc-note' }, '原组合共用连接名称。此处仅修改当前设备角色，复用此连接的任务也会受影响。'),
          h('div', { className: 'dc-grid' },
            input('连接名称', 'name', { value: form.name, placeholder: form.create ? '默认使用管理地址' : '请填写连接名称', disabled: locked || form.paired,
              onChange: e => set({ name: e.target.value }) }),
            input('管理地址', 'ip', { placeholder: 'IP 或主机名' }),
            input('SSH 端口', 'port', { type: 'number', min: 1, max: 65535 }),
            input('用户名', 'username'),
            field('认证方式', h('select', { 'aria-label': '认证方式' + suffix, value: ep.auth_kind, disabled: locked,
              onChange: e => update('auth_kind', e.target.value) }, h('option', { value: 'password' }, '密码'), h('option', { value: 'key' }, '私钥文件'))),
            ep.auth_kind === 'key' ? h(React.Fragment, null, input('私钥路径', 'key_path', { placeholder: '~/.ssh/lab 或绝对路径' }),
              h('small', { className: 'md-muted' }, '请核对旧配置。~/ 使用当前登录用户目录，可填写绝对路径指定其他私钥。'),
              input('私钥口令', 'passphrase', { ...secret, placeholder: item.keepPassphrase ? '留空保留原口令' : '可选' }))
              : input('SSH 密码', 'password', { ...secret, placeholder: item.keepPassword ? '留空保留已保存的密码' : '请输入密码' })),
          kind !== 'switch' && (item.moved
            ? h('small', { className: 'dc-note' }, '更换管理地址或 SSH 端口会清除原目标的核验设置与组合参数。建议新建连接保留原记录，或保存后重新配置。')
            : verification())),
        h('div', { className: 'md-row' },
          testing === id ? button(h(React.Fragment, null, waitMark(h), '停止测试'), () => {
            pending.current?.abort(); pending.current = null; setTesting('')
          }, { disabled: false, 'aria-label': '停止测试' }) : button('测试连接', () => test(item), { 'aria-label': '测试连接' + suffix, disabled: locked || !!item.error }),
          !!issue(item) && h('small', { className: 'md-muted' }, !item.form && !catalog && waitMark(h), issue(item)),
          !testing && Object.hasOwn(results, id) && h('span', { role: 'status', className: results[id] === true ? 'dc-ok' : 'dc-note' },
            results[id] === true ? 'SSH 连接成功' : results[id] || '连接失败，请核对地址、端口与登录凭据后重试。'),
          current && item.draft && button('撤销修改', () => edit({ id }), { className: 'md-btn md-light', 'aria-label': '撤销修改' + suffix })))
    }
    return h('section', { className: 'md-card dc-editor', 'data-testid': 'device-connection', 'aria-label': '设备连接' },
      h('style', null, css),
      h('div', { className: 'dc-mode' }, button('手动建档', () => mode(false), { 'aria-pressed': !collect }),
        button('SSH 自动采集', () => mode(true), { 'aria-pressed': collect })),
      !collect ? h('small', { className: 'md-muted' }, '无需登录。选择 SSH 自动采集可填写用户名和密码，或复用已有连接。') :
        h(React.Fragment, null,
          h('small', { className: 'md-muted' }, '连接随设备一起保存。测试仅验证 SSH 登录。' + (array ? '每控一条，实际登录控以采集结果为准。' : '')),
          catalog?.error && h('div', { className: 'md-row' }, h('small', { className: 'dc-note' }, catalog.error), button('重试', () => setCatalog(null))),
          entries.map(rowView),
          rows.some(r => r.endpoint) && h('small', { className: 'md-muted' }, '切换到手动建档将放弃未保存的连接修改。'),
          array && button('添加控制器连接', () => change([...rows, newRow(device, false)]), { disabled: locked || rows.length >= 4 })))
  }
}
