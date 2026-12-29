import { injectionRequest, useInjectionRead } from './injection-request.js'
import { deskIcon } from './verification-workspace-ui.js'

const states = {
  remote: '未取包', queued: '等待下载', downloading: '下载中', verifying: '校验中',
  ready: '已校验', failed: '取包失败', cancelled: '已取消', missing: '文件缺失',
}
const transferring = item => ['queued', 'downloading', 'verifying'].includes(item.state)
const button = (h, label, onClick, disabled, className, attrs) =>
  h('button', { type: 'button', onClick, disabled, className, ...attrs }, label)
const join = (...parts) => parts.filter(Boolean).join(' · ')
const size = n => {
  if (!Number.isFinite(n) || n < 0) return '未知'
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(1, n)) / 10))
  return (n / (1024 ** unit)).toFixed(unit ? 1 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit]
}

// One snapshot per view, even if a receipt contains dozens of packages. The
// backend owns transfers, so hiding a view only stops these status reads.
export function useBuildPackages(React, { scope, visible, reload, buildId }) {
  const snapshot = useInjectionRead(React, {
    query: { ...scope, view: 'pipeline-packages', ...(buildId && { build_id: buildId }) },
    visible, reload, interval: 1500,
    select: ({ settings, packages }) => {
      if (!settings || typeof settings.root !== 'string' || !Array.isArray(packages) ||
        packages.some(row => !row?.id || !Object.hasOwn(states, row.state) || (buildId && row.build_id !== buildId))) {
        throw new Error('构建包记录与当前工作区不符，请刷新。')
      }
      return { settings, packages }
    },
    active: ({ packages }) => packages.some(transferring),
  })
  const writing = React.useRef(false)
  const [busy, setBusy] = React.useState(false)
  const disabled = busy || !visible || !!snapshot.error
  const run = async input => {
    if (disabled || writing.current) return false
    writing.current = true
    setBusy(true)
    snapshot.stop()
    try {
      const reply = await injectionRequest({ ...scope, ...input })
      if (reply.ok !== true) throw new Error('未收到操作回执，请刷新确认。')
      return true
    } finally {
      snapshot.retry()
      writing.current = false
      setBusy(false)
    }
  }
  return { ...snapshot, run, busy, disabled }
}

async function openDirectory(path) {
  const result = await globalThis.window?.__PANGEA_BUILD_LINK__?.openDirectory?.(path)
  if (result !== 'opened') throw new Error('无法打开目录，请复制路径后在文件管理器中查看。')
}

async function copyPath(path) {
  try {
    const clipboard = globalThis.navigator?.clipboard || globalThis.window?.navigator?.clipboard
    await clipboard.writeText(path)
    return '已复制路径'
  } catch {
    throw new Error('复制失败，请手动复制下方路径。')
  }
}

function useMessage(React) {
  const [message, setMessage] = React.useState(null)
  const wrap = async operation => {
    setMessage(null)
    try {
      const text = await operation()
      if (typeof text === 'string') setMessage({ text })
    } catch (err) {
      setMessage({ error: true, text: err.message || '操作失败，请刷新后重试。' })
    }
  }
  return [wrap, message && React.createElement('span', { className: 'bp-message', role: message.error ? 'alert' : 'status' }, message.text)]
}

export function PackageTransfer({ React, item, store, compact }) {
  const h = React.createElement
  const [confirm, ask] = React.useState(false)
  const [wrap, message] = useMessage(React)
  const { id, state, path, pinned, in_use, bytes_written: written, total_bytes: total } = item
  const active = transferring(item)
  const ready = state === 'ready' && !!path
  const retry = state !== 'remote'
  const progress = state === 'downloading' && total > 0 && Number.isFinite(written)
  const waiting = ['remote', 'missing'].includes(state)
  const amount = waiting ? (total > 0 && size(total)) : progress ? Math.floor(100 * written / total) + '% · ' + size(written) + ' / ' + size(total)
    : ready || state === 'verifying' ? size(total || written) : written > 0 && '已下载 ' + size(written)
  const { disabled } = store
  const send = (action, extra) => () => wrap(async () => {
    ask(false)
    await store.run({ action: 'pipeline-package-' + action, id, ...extra })
  })
  const partial = ['failed', 'cancelled'].includes(state) && written > 0
  const canDelete = (ready || partial) && !pinned && !in_use
  return h('div', { className: 'bp-transfer', 'data-state': state },
    h('div', { className: 'bp-line' },
      h('span', { className: 'bp-state' }, states[state]),
      amount && h('span', null, amount),
      in_use && h('span', null, '使用中'),
      pinned && h('span', null, '已保留'),
      h('div', { className: 'bp-line bp-actions' },
        active && button(h, '取消取包', send('cancel'), disabled),
        !active && !ready && button(h, retry ? '重新取包' : '取包', send('fetch'), disabled || !item.can_fetch, 'bp-primary'),
        ready && button(h, '打开目录', () => wrap(() => openDirectory(path.replace(/[^\\/]+$/, '').replace(/([^:])[\\/]$/, '$1'))), disabled, 'bp-primary'),
        ready && button(h, '复制路径', () => wrap(() => copyPath(path)), disabled),
        !compact && !active && (ready || pinned) && button(h, pinned ? '取消保留' : '保留', send('pin', { pinned: !pinned }), disabled),
        !compact && (ready || partial) && button(h, partial ? '删除临时文件' : '删除本地包', () => ask(true), disabled || !canDelete || confirm, 'bp-delete',
          { title: in_use ? '包正在使用中' : pinned ? '请先取消保留' : '只删除本地文件' }))),
    state === 'downloading' && h('progress', { 'aria-label': '取包进度 ' + item.package_id,
      ...(progress && { value: written, max: total }) }),
    !active && !ready && !item.can_fetch && !item.message && h('span', null, '当前构建服务不可取包，请检查绑定和取包能力。'),
    item.message && h('span', { className: 'bp-note' }, item.message),
    message,
    ready && h('code', { className: 'bp-path' }, path),
    confirm && canDelete && h('div', { className: 'bp-line bp-warning', role: 'group', 'aria-label': '确认删除本地包' },
      h('span', null, '将删除此包的本地文件，保留远端包和构建记录。'),
      button(h, '返回', () => ask(false), disabled),
      button(h, '确认删除', send('delete'), disabled, 'bp-delete')))
}

function PackageSettings({ React, store, settingsOpen }) {
  const h = React.createElement
  const { settings } = store.data
  const [edit, setEdit] = React.useState(settingsOpen)
  const [directory, change] = React.useState(settings.directory)
  const [auto, toggle] = React.useState(settings.auto_fetch)
  const [picking, setPicking] = React.useState(false)
  const [wrap, message] = useMessage(React)
  const disabled = store.disabled || picking
  const picker = globalThis.window?.__DSH_DIRECTORY_PICKER__
  const pick = () => wrap(async () => {
    setPicking(true)
    try {
      const chosen = await picker.pick({ purpose: 'build-packages' })
      if (chosen) change(chosen)
    } finally { setPicking(false) }
  })
  const save = () => wrap(async () => {
    if (await store.run({ action: 'pipeline-packages-config', auto_fetch: auto, directory: directory.trim() })) {
      setEdit(false)
      return '存储设置已保存'
    }
  })
  const openForm = value => wrap(() => {
    change(settings.directory)
    toggle(settings.auto_fetch)
    setEdit(value)
  })
  return h('section', { className: 'bp-panel bp-storage', 'aria-label': '构建包存储' },
    h('div', { className: 'bp-line' },
      h('strong', null, '存储目录'),
      h('span', null, '剩余空间 ' + size(settings.free_bytes)),
      h('span', null, !settings.auto_fetch ? '自动取包已关闭' : settings.can_fetch ? '自动取包已开启' : '自动取包待接入'),
      h('div', { className: 'bp-line bp-actions' },
        button(h, '打开存储目录', () => wrap(() => openDirectory(settings.root)), disabled),
        button(h, '复制目录', () => wrap(() => copyPath(settings.root)), disabled),
        !edit && button(h, '存储设置', () => openForm(true), disabled, 'bp-primary'))),
    h('code', { className: 'bp-path' }, settings.root),
    !settings.can_fetch && h('span', { className: 'bp-note' }, '请在「设置 → 流程绑定」选择支持取包的构建 Skill。已下载的包仍可查看。'),
    edit && h('div', { className: 'bp-form' },
      h('label', { className: 'bp-line' },
        h('input', { type: 'checkbox', checked: auto, disabled, onChange: e => toggle(e.currentTarget.checked) }),
        '构建成功后自动下载主包'),
      h('div', { className: 'bp-line' },
        h('input', { type: 'text', 'aria-label': '构建包保存目录', placeholder: '留空使用默认目录', value: directory, disabled,
          onInput: e => change(e.currentTarget.value) }),
        picker?.pick && button(h, '选择目录', pick, disabled),
        button(h, '恢复默认目录', () => change(''), disabled || !directory)),
      h('div', { className: 'bp-line' },
        h('span', null, '更改目录只影响后续下载，已有文件保留在原位置。'),
        h('div', { className: 'bp-line bp-actions' },
          button(h, '取消', () => openForm(false), disabled),
          button(h, '保存设置', save, disabled, 'bp-primary')))),
    message)
}

const pageSize = 20
function PackageList({ React, store }) {
  const h = React.createElement
  const [query, search] = React.useState('')
  const [filter, select] = React.useState('all')
  const [page, setPage] = React.useState(0)
  const rows = store.data.packages
  const term = query.trim().toLowerCase()
  const visible = rows.filter(row => {
    if (filter === 'ready' && row.state !== 'ready') return false
    if (filter === 'active' && !transferring(row)) return false
    if (filter === 'pinned' && !row.pinned) return false
    if (filter === 'retry' && !['failed', 'missing', 'cancelled'].includes(row.state)) return false
    return !term || [row.package_id, row.file_name, row.build_id, row.request_id, row.job_id, row.package_sha256].join(' ').toLowerCase().includes(term)
  })
  const pages = Math.ceil(visible.length / pageSize)
  const current = Math.max(0, Math.min(page, pages - 1))
  const items = visible.slice(current * pageSize, (current + 1) * pageSize)
  return h('section', { className: 'bp-panel', 'aria-label': '构建包列表' },
    h('div', { className: 'bp-line bp-filter' },
      h('strong', null, '构建包 · ' + visible.length),
      h('div', { className: 'bp-line bp-actions' },
        h('input', { type: 'search', 'aria-label': '搜索构建包', value: query, placeholder: '包名、构建号或摘要',
          onInput: e => { search(e.currentTarget.value); setPage(0) } }),
        h('select', { 'aria-label': '筛选构建包', value: filter, onChange: e => { select(e.currentTarget.value); setPage(0) } },
          Object.entries({ all: '全部状态', active: '取包中', ready: '已校验', retry: '可重试', pinned: '已保留' })
            .map(([id, label]) => h('option', { key: id, value: id }, label))))),
    !visible.length && h('p', { className: 'bp-empty' }, !rows.length
      ? '暂无构建包。流水线返回的产物将在这里显示。' : '没有匹配的构建包。'),
    items.map(item => h('article', { key: item.id, className: 'bp-row', 'aria-label': item.package_id },
      h('div', { className: 'bp-line' }, deskIcon(h, 'box', 16),
        h('strong', null, item.file_name || item.package_id), item.primary && h('span', { className: 'bp-main' }, '主包'),
        h('span', null, join(item.file_name && item.file_name !== item.package_id && item.package_id, item.build_id, item.job_id)),
        item.created_at && h('time', null, new Date(item.created_at).toLocaleString())),
      h(PackageTransfer, { key: item.state, React, item, store }),
      h('details', null, h('summary', null, '查看构建信息'),
        h('code', null, '请求编号 · ' + item.request_id),
        item.task_count > 0 && h('code', null, '出包清单 · ' + item.task_count + ' 条打桩任务'),
        item.commits?.map(repo => h('code', { key: repo.repo_id }, join(repo.repo_id, repo.branch, repo.commit))),
        h('code', null, '产物引用 · ' + item.artifact_ref),
        h('code', null, 'SHA-256 · ' + item.package_sha256)))),
    pages > 1 && h('nav', { className: 'bp-line bp-actions', 'aria-label': '构建包分页' },
      button(h, '上一页', () => setPage(current - 1), current === 0),
      h('span', null, current + 1 + ' / ' + pages),
      button(h, '下一页', () => setPage(current + 1), current + 1 === pages)))
}

function PackageWorkspace({ React, scope, visible = true, reload, onBack, backLabel, settingsOpen = false }) {
  const h = React.createElement
  const store = useBuildPackages(React, { scope, visible, reload })
  return h('section', { className: 'bp-ui bp-page', 'aria-label': '构建包管理' },
    h('style', null, buildPackagesStyle),
    h('div', { className: 'bp-line bp-heading' },
      onBack && button(h, backLabel || '返回', onBack),
      h('h2', null, '构建包管理'),
      h('div', { className: 'bp-actions' }, button(h, '刷新', store.retry, store.busy))),
    store.error && h('div', { role: 'alert' }, store.error),
    !store.data && !store.error && h('div', { role: 'status' }, '正在读取构建包…'),
    store.data && h(PackageSettings, { React, settingsOpen, store }),
    store.data && h(PackageList, { React, store }))
}

export function BuildPackages(props) {
  return props.React.createElement(PackageWorkspace, { ...props, key: JSON.stringify(props.scope) })
}

export const buildPackagesStyle = `
.bp-ui {
  --bp-ink:var(--pangea-ink,#14233c); --bp-muted:var(--pangea-muted,#52627a); --bp-line:var(--pangea-line,#dce3ed);
  --bp-blue:var(--pangea-link,#075fd4); --bp-white:var(--pangea-surface,#fff);
  font:13px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  color:var(--bp-muted); min-width:0; overflow-wrap:anywhere; font-variant-numeric:tabular-nums
}
.bp-ui *, .bp-ui { box-sizing:border-box }
.bp-ui.bp-page { display:grid; grid-template-columns:minmax(0,1fr); align-content:start; gap:16px; width:100%; max-width:1500px;
  margin-inline:auto; padding:clamp(14px,2.4vw,32px) }
.bp-ui .bp-line { display:flex; align-items:center; gap:8px 12px; flex-wrap:wrap; min-width:0 }
.bp-ui .bp-line>* { min-width:0; max-width:100% }
.bp-ui .bp-actions { margin-left:auto; gap:6px; justify-content:flex-end }
.bp-ui .bp-heading h2 { font-size:20px; line-height:1.35; color:var(--bp-ink); margin:0 }
.bp-ui .bp-panel { background:var(--bp-white); padding:18px 20px; border:1px solid var(--bp-line); border-radius:14px }
.bp-ui .bp-panel strong { color:var(--bp-ink); font-weight:600; font-size:14px }
.bp-ui .bp-storage, .bp-ui .bp-form, .bp-ui .bp-transfer { display:grid; gap:9px; grid-template-columns:minmax(0,1fr) }
.bp-ui .bp-form, .bp-ui .bp-row { margin-top:14px; border-top:1px solid var(--bp-line); padding-top:14px }
.bp-ui .bp-form label { font:inherit; color:var(--bp-ink); cursor:pointer; margin:0 }
.bp-ui .bp-line :is(input[type=text],input[type=search],select) {
  max-width:100%; border-radius:8px; font:inherit; color:var(--bp-ink); background:var(--bp-white);
  border:1px solid var(--bp-line); min-width:0; min-height:34px; padding:6px 10px; margin:0
}
.bp-ui .bp-line input[type=checkbox] { width:16px; height:16px; margin:0; cursor:pointer; accent-color:var(--bp-blue) }
.bp-ui .bp-form input[type=text] { flex:1 1 280px }
.bp-ui .bp-filter input[type=search] { flex:1 1 160px; width:240px }
.bp-ui .bp-filter select { width:auto }
.bp-ui .bp-line button, .bp-ui .bp-line button+button {
  min-height:31px; display:inline-flex; align-items:center; justify-content:center; flex:none; gap:5px;
  border-radius:8px; margin:0; border:1px solid var(--bp-line); padding:5px 11px;
  color:var(--bp-ink); background:var(--bp-white); font:inherit; font-weight:500; font-size:13px;
  cursor:pointer; box-shadow:none
}
.bp-ui .bp-line button:not(:disabled):hover { border-color:#94b7ed; color:var(--bp-blue); background:#f2f7ff }
.bp-ui .bp-line button.bp-primary { color:#fff; border-color:var(--bp-blue); background:var(--bp-blue) }
.bp-ui .bp-line button.bp-primary:hover:not(:disabled) { background:#064bab; color:white; border-color:#064bab }
.bp-ui .bp-line button:is(.bp-delete,.bp-delete:hover:not(:disabled)), .bp-ui [role=alert] { color:#b22e3f }
.bp-ui .bp-line button:disabled { opacity:.5; cursor:default }
.bp-ui :is(button,input,select,summary):focus-visible { outline:2px solid #619ff8; outline-offset:2px }
.bp-ui .bp-row time { font-size:12px; color:var(--bp-muted); margin-left:auto }
.bp-ui .bp-row details { padding:0; border:none; margin:6px 0 0 }
.bp-ui .bp-row details summary { width:fit-content; cursor:pointer; padding:0; font-size:12px; color:var(--bp-muted); font-weight:400 }
.bp-ui .bp-panel details code, .bp-ui .bp-path { display:block; overflow-wrap:anywhere; white-space:pre-wrap;
  user-select:text; color:var(--bp-muted); font:12.5px/1.6 Consolas,monospace }
.bp-ui .bp-path { background:var(--pangea-canvas,#f3f6fa); border-radius:7px; padding:6px 10px }
.bp-ui .bp-transfer { margin-top:6px; gap:6px }
.bp-ui .bp-transfer progress { width:100%; height:7px; accent-color:var(--bp-blue) }
.bp-ui .bp-state,.bp-ui .bp-main { border-radius:6px; padding:2px 8px; color:#3f536c; background:#ebeff5; font-size:12px }
.bp-ui [data-state=ready] .bp-state { color:#107251; background:#dcf7ec }
.bp-ui [data-state]:is([data-state=failed],[data-state=missing]) .bp-state,.bp-ui .bp-warning { color:#a04019; background:#fff1e5 }
.bp-ui .bp-note { color:#86551a }
.bp-ui [data-state]:is([data-state=queued],[data-state=downloading],[data-state=verifying]) .bp-state,.bp-ui .bp-main { color:#0957bd; background:#e9f2ff }
.bp-ui .bp-warning { padding:10px; border-radius:8px }
.bp-ui .bp-empty { text-align:center; padding:30px 0 }
.bp-ui nav.bp-actions { margin-top:16px }
`
