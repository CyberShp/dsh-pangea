import { waitMark } from './verification-motion.js'
import { injectionRequest, useInjectionRead } from './injection-request.js'
import { deskIcon } from './verification-workspace-ui.js'

const states = {
  remote: '未取包', queued: '等待下载', downloading: '下载中', verifying: '校验中',
  ready: '本地包已校验', failed: '取包失败', cancelled: '已取消', missing: '本地缺失',
}
const variantOrigins = { platform: '平台回执', rule: '主包规则', parameter: '构建参数' }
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
    visible, reload, interval: ({ packages }) => packages.some(transferring) ? 1500 : 15000,
    select: ({ settings, packages }) => {
      if (!settings || typeof settings.root !== 'string' || !Array.isArray(packages) ||
        packages.some(row => !row?.id || !Object.hasOwn(states, row.state) || (buildId && row.build_id !== buildId))) {
        throw new Error('构建包记录与当前工作区不符，请刷新。')
      }
      return { settings, packages }
    },
    active: ({ settings, packages }) => !!settings.inbox || packages.some(transferring),
  })
  const writing = React.useRef(false)
  const [pending, setBusy] = React.useState('')
  const busy = Boolean(pending)
  React.useEffect(() => {
    if (!visible) return
    const refresh = event => { if (!writing.current && event.detail?.source !== 'extensions') snapshot.retry() }
    window.addEventListener('pangea-bindings-changed', refresh)
    return () => window.removeEventListener('pangea-bindings-changed', refresh)
  }, [visible])
  const disabled = busy || !visible || !!snapshot.error
  const run = async input => {
    if (disabled || writing.current) return false
    writing.current = true
    setBusy(input.action)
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
  return { ...snapshot, run, pending, busy, disabled }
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

function stages(h, item, linked) {
  const { deployment, verification } = item
  const environment = deployment || verification
  const stage = (text, done) => h('span', { className: done ? 'bp-done' : 'bp-pending' }, text)
  return h('div', { className: 'bp-line bp-stages', 'aria-label': '构建包进度' },
    stage('构建成功', true), stage('远端包已登记', true),
    stage(item.state === 'ready' && item.path ? '本地包已校验' : item.state === 'missing' ? '本地缺失' : '本地待校验',
      item.state === 'ready' && !!item.path),
    item.progress_unavailable ? stage(linked ? '部署记录待核对' : '部署与核验记录暂不可读', false)
      : stage(deployment ? '已部署' + (deployment.source === 'manual' ? '（人工登记）' : '') : '未登记部署', !!deployment),
    item.progress_unavailable ? linked && stage('核验记录待核对', false)
      : stage(verification?.passed ? '真机核验通过' : verification ? '真机核验未通过' : '待真机核验', verification?.passed),
    !linked && environment && h('span', null, environment.environment_name || environment.environment_id))
}

function linkedVersion(h, item) {
  const repos = item.commits || []
  const repo = repos[0]
  const count = item.repository_count || repos.length
  const field = (label, value) => h('span', { className: 'bp-field' }, label, value)
  return h('div', { className: 'bp-line bp-source' },
    repo && field('仓库', h('b', { title: repo.repo_id }, repo.repo_id)),
    repo && field('构建分支', h('b', { title: repo.branch }, deskIcon(h, 'branch', 15), h('span', null, repo.branch))),
    repo && field('提交', h('b', { className: 'bp-hash', title: repo.commit }, repo.commit.slice(0, 10))),
    count > 1 && h('span', null, '等 ' + count + ' 个仓库'),
    item.checkout_status === 'unverified' && h('span', { className: 'bp-note' }, '未核对业务仓'),
    h('details', null, h('summary', null, '路径与版本详情'),
      h('div', { className: 'bp-details' },
        item.state === 'ready' && item.path && h('code', { className: 'bp-path' }, item.path),
        item.state !== 'ready' && item.file_name && h('code', null, '包名 · ' + item.file_name),
        item.parameters?.manifest_branch && h('code', null, '构建基线 · ' + item.parameters.manifest_branch),
        repos.map(r => h('code', { key: r.repo_id }, join('提交清单', r.repo_id, r.branch, r.commit))),
        item.checkout_repositories?.map(r => h('code', { key: 'checkout-' + r.repo_id }, join('实际检出', r.repo_id, r.branch, r.commit))),
        h('code', null, join('构建编号', item.build_id, item.job_id)),
        h('code', null, '包编号 · ' + item.package_id),
        h('code', null, '请求编号 · ' + item.request_id),
        h('code', null, 'SHA-256 · ' + item.package_sha256))))
}

export function PackageTransfer({ React, item, store, linked = false, compact = linked }) {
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
  const manual = store.data?.settings?.fetch_mode === 'manual'
  const send = (action, extra) => () => wrap(async () => {
    ask(false)
    await store.run({ action: 'pipeline-package-' + action, id, ...extra })
  })
  const partial = ['failed', 'cancelled'].includes(state) && written > 0
  const canDelete = (ready || partial) && !pinned && !in_use
  const expired = item.error_code === 'ARTIFACT_EXPIRED'
  const variant = item.variant && item.variant !== 'platform' && (item.primary || item.variant_source === 'platform') &&
    join(variantOrigins[item.variant_source] || '主包标记', item.variant)
  const origin = ready && (item.source === 'manual' ? '人工放包' : '自动取包')
  const environment = item.deployment || item.verification
  return h('div', { className: 'bp-transfer', 'data-state': state },
    !linked && stages(h, item),
    h('div', { className: 'bp-line bp-info' },
      linked && h('span', { className: 'bp-symbol' }, deskIcon(h, 'box', 22)),
      linked && h('strong', { title: item.file_name || item.package_id }, item.file_name || item.package_id),
      !ready && state !== 'missing' && h('span', { className: 'bp-state' }, active && !store.error && waitMark(h, state === 'queued' ? 'queued' : 'working'), states[state]),
      !linked && amount && h('span', null, amount),
      !linked && origin && h('span', null, origin),
      variant && h('span', { className: 'bp-variant' }, variant),
      linked && (origin || amount) && h('span', null, join(origin, amount)),
      !linked && item.checkout_status === 'unverified' && h('span', { className: 'bp-note' }, '未核对业务仓'),
      in_use && h('span', null, '使用中'),
      pinned && h('span', null, '已保留'),
      h('div', { className: 'bp-line bp-actions' },
        active && button(h, '取消取包', send('cancel'), disabled),
        !manual && !active && !ready && !expired && button(h, retry ? '重新取包' : '取包', send('fetch'), disabled || !item.can_fetch, 'bp-primary'),
        ready && button(h, '打开目录', () => wrap(() => openDirectory(path.replace(/[^\\/]+$/, '').replace(/([^:])[\\/]$/, '$1'))), disabled, linked ? undefined : 'bp-primary'),
        ready && button(h, '复制路径', () => wrap(() => copyPath(path)), disabled),
        linked && button(h, deskIcon(h, 'refresh', 16), store.retry, store.busy, 'bp-refresh', { 'aria-label': '刷新包状态', title: '刷新包状态' }),
        !compact && !active && (ready || pinned) && button(h, pinned ? '取消保留' : '保留', send('pin', { pinned: !pinned }), disabled),
        !compact && (ready || partial) && button(h, partial ? '删除临时文件' : '删除本地包', () => ask(true), disabled || !canDelete || confirm, 'bp-delete',
          { title: in_use ? '包正在使用中' : pinned ? '请先取消保留' : '只删除本地文件' }))),
    !compact && !!item.previous_parts?.length && h('details', null,
      h('summary', null, '原目录临时文件 · ' + size(item.previous_parts.reduce((n, part) => n + part.bytes, 0))),
      item.previous_parts.map(part => h('code', { className: 'bp-path', key: part.path || part.root }, (part.path || part.root) + ' · ' + size(part.bytes))),
      !active && button(h, '清理原目录临时文件', send('clear-parts'), disabled || pinned || in_use, 'bp-delete')),
    state === 'downloading' && h('progress', { 'aria-label': '取包进度 ' + item.package_id,
      ...(progress && { value: written, max: total }) }),
    !active && !ready && manual && compact && h('span', null, '仅人工放包，请在「构建包管理」打开放包目录。'),
    !active && !ready && !manual && !item.can_fetch && !item.message &&
      h('span', null, '此包暂不可下载，请检查原构建服务及「流程绑定 → 构建包获取」。'),
    item.message && h('span', { className: 'bp-note' }, join(manual && item.error_code && '上次取包', item.error_code, item.message)),
    message,
    linked && linkedVersion(h, item),
    linked && stages(h, item, true),
    linked && environment && h('span', null, '记录环境 · ' + (environment.environment_name || environment.environment_id)),
    !linked && ready && h('code', { className: 'bp-path' }, path),
    confirm && canDelete && h('div', { className: 'bp-line bp-warning', role: 'group', 'aria-label': '确认删除本地包' },
      h('span', null, item.previous_parts?.length ? '将删除此包的本地文件和原目录临时文件，保留远端包和构建记录。' : '将删除此包的本地文件，保留远端包和构建记录。'),
      button(h, '返回', () => ask(false), disabled),
      button(h, '确认删除', send('delete'), disabled, 'bp-delete')))
}

function PackageSettings({ React, store, settingsOpen }) {
  const h = React.createElement
  const { settings } = store.data
  const manual = settings.fetch_mode === 'manual'
  const [edit, setEdit] = React.useState(settingsOpen)
  const [directory, change] = React.useState(settings.directory)
  const [auto, toggle] = React.useState(settings.auto_fetch)
  const [timeout, setTimeoutMinutes] = React.useState(settings.fetch_timeout_minutes ?? 30)
  const validTimeout = manual || (Number.isInteger(+timeout) && +timeout >= 1 && +timeout <= 1440)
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
    const minutes = manual ? settings.fetch_timeout_minutes ?? 30 : +timeout
    if (await store.run({ action: 'pipeline-packages-config', auto_fetch: manual ? settings.auto_fetch : auto, directory: directory.trim(),
      ...((settings.fetch_timeout_minutes != null || minutes !== 30) && { fetch_timeout_minutes: minutes }) })) {
      setEdit(false)
      return '存储设置已保存'
    }
  })
  const openForm = value => wrap(() => {
    change(settings.directory)
    toggle(settings.auto_fetch)
    setTimeoutMinutes(settings.fetch_timeout_minutes ?? 30)
    setEdit(value)
  })
  return h('section', { className: 'bp-panel bp-storage', 'aria-label': '构建包存储' },
    h('div', { className: 'bp-line' },
      h('strong', null, '存储目录'),
      h('span', null, '剩余空间 ' + size(settings.free_bytes)),
      h('span', null, manual ? '仅人工放包' : join(settings.fetch_mode === 'skill' && join('独立取包 Skill', settings.fetch_provider),
        !settings.auto_fetch ? '自动取包已关闭' : settings.can_fetch ? '自动取包已开启' : '自动取包待接入')),
      h('div', { className: 'bp-line bp-actions' },
        button(h, '打开存储目录', () => wrap(() => openDirectory(settings.root)), disabled),
        button(h, '复制目录', () => wrap(() => copyPath(settings.root)), disabled),
        !edit && button(h, '存储设置', () => openForm(true), disabled, 'bp-primary'))),
    h('code', { className: 'bp-path' }, settings.root),
    manual && h('span', null, '可在「设置 → 流程绑定 → 构建包获取」恢复网络下载。恢复后沿用原自动下载设置。'),
    !manual && !settings.can_fetch && h('span', { className: 'bp-note' },
      '请在「设置 → 流程绑定」检查打桩自动构建和构建包获取。已下载的包仍可查看。'),
    edit && h('div', { className: 'bp-form' },
      h('label', { className: 'bp-line' },
        h('input', { type: 'checkbox', checked: !manual && auto, disabled: disabled || manual, onChange: e => toggle(e.currentTarget.checked) }),
        '构建成功后自动下载主包'),
      h('label', { className: 'bp-line' }, '单次取包超时（分钟）', h('input', {
        'aria-label': '单次取包超时（分钟）', type: 'number', min: 1, max: 1440, step: 1, disabled: disabled || manual,
        value: manual ? settings.fetch_timeout_minutes ?? 30 : timeout,
        onInput: e => setTimeoutMinutes(e.currentTarget.value), 'aria-invalid': !validTimeout,
      }), !validTimeout && h('span', { role: 'alert' }, '请输入 1 到 1440 的整数')),
      h('div', { className: 'bp-line' },
        h('input', { type: 'text', 'aria-label': '构建包保存目录', placeholder: '数据根目录，留空使用默认位置', value: directory, disabled,
          onInput: e => change(e.currentTarget.value) }),
        picker?.pick && button(h, '选择目录', pick, disabled),
        button(h, '恢复默认目录', () => change(''), disabled || !directory)),
      h('div', { className: 'bp-line' },
        h('span', null, '新位置下自动创建包目录和 inbox。已有文件保留在原位置。'),
        h('div', { className: 'bp-line bp-actions' },
          button(h, '取消', () => openForm(false), disabled),
          button(h, '保存设置', save, disabled || !validTimeout, 'bp-primary')))),
    message)
}

function ManualInbox({ React, store }) {
  const h = React.createElement
  const [wrap, message] = useMessage(React)
  const { inbox, drops = [] } = store.data.settings
  const label = { verified: '已接收', pending: '等待文件写完', unmatched: '未匹配，已保留', quarantined: '已隔离', failed: '接收失败' }
  const scan = () => wrap(async () => {
    if (await store.run({ action: 'pipeline-package-scan' })) return '已扫描人工放包目录'
  })
  if (!inbox) return null
  return h('section', { className: 'bp-panel bp-storage', 'aria-label': '人工放包' },
    h('div', { className: 'bp-line' }, h('strong', null, '人工放包'),
      h('span', null, '按 SHA-256 自动匹配已登记的包。未匹配的文件保留在原处。'),
      h('div', { className: 'bp-line bp-actions' },
        button(h, '打开放包目录', () => wrap(() => openDirectory(inbox)), store.disabled),
        button(h, '复制放包目录', () => wrap(() => copyPath(inbox)), store.disabled),
        button(h, store.pending === 'pipeline-package-scan' ? h(React.Fragment, null, waitMark(h), '正在扫描…') : '立即扫描', scan, store.disabled, 'bp-primary'))),
    h('code', { className: 'bp-path' }, inbox), message,
    drops.length > 0 && h('details', null, h('summary', null, '最近放包记录 · ' + drops.length),
      drops.map(row => h('div', { key: row.name, className: 'bp-line bp-drop' },
        h('span', null, row.name), h('span', null, size(row.size)),
        h('span', { className: row.state === 'verified' ? 'bp-done' : 'bp-note' }, row.state === 'pending' && !store.error && waitMark(h, 'queued'), label[row.state] || '待核对'),
        row.message && h('span', null, row.message),
        row.path && row.state === 'quarantined' && button(h, '打开隔离目录', () => wrap(() => openDirectory(row.path)), store.disabled),
        row.package_sha256 && h('code', null, row.package_sha256)))))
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
    if (filter === 'retry' && (!['failed', 'missing', 'cancelled'].includes(row.state) || row.error_code === 'ARTIFACT_EXPIRED')) return false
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
        item.verified_at && h('code', null, '上次校验 · ' + new Date(item.verified_at).toLocaleString()),
        item.environments?.map(env => h('code', { key: env.target_key || env.environment_id },
          join(env.deployment?.environment_name || env.verification?.environment_name || env.environment_id,
            env.deployment && '部署登记 ' + new Date(env.deployment.at).toLocaleString(),
            env.verification && (env.verification.passed ? '通过' : '未通过') + ' · ' + env.verification.id))),
        item.task_count > 0 && h('code', null, '出包清单 · ' + item.task_count + ' 条打桩任务'),
        item.commits?.map(repo => h('code', { key: repo.repo_id }, join('提交清单', repo.repo_id, repo.branch, repo.commit))),
        item.checkout_repositories?.map(repo => h('code', { key: 'checkout-' + repo.repo_id }, join('实际检出', repo.repo_id, repo.branch, repo.commit))),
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
    !store.data && !store.error && h('div', { role: 'status' }, waitMark(h), '正在读取构建包…'),
    store.data && h(PackageSettings, { React, settingsOpen, store }),
    store.data && h(ManualInbox, { React, store }),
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
.bp-ui .bp-line :is(input[type=text],input[type=search],input[type=number],select) {
  max-width:100%; border-radius:8px; font:inherit; color:var(--bp-ink); background:var(--bp-white);
  border:1px solid var(--bp-line); min-width:0; min-height:34px; padding:6px 10px; margin:0
}
.bp-ui .bp-line input[type=checkbox] { width:16px; height:16px; margin:0; cursor:pointer; accent-color:var(--bp-blue) }
.bp-ui .bp-form input[type=text] { flex:1 1 280px }
.bp-ui .bp-form input[type=number] { width:92px }
.bp-ui .bp-drop {padding:8px 0;border-top:1px solid var(--bp-line)}
.bp-ui .bp-stages {font-size:12px;gap:5px 12px}
.bp-ui .bp-stages .bp-done,.bp-ui .bp-stages .bp-pending {display:inline-flex;align-items:center;gap:5px}
.bp-ui .bp-stages :is(.bp-done,.bp-pending)::before {content:"";width:7px;height:7px;border:1px solid currentColor;border-radius:50%}
.bp-ui .bp-done {color:#087451}
.bp-ui .bp-stages .bp-done::before {background:currentColor}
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
.bp-ui .bp-linked { padding:0; container-type:inline-size; overflow:hidden }
.bp-linked .bp-transfer { margin:0; padding:20px 24px; gap:16px }
.bp-linked .bp-info strong { font-size:16px; max-width:min(100%,42ch); white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
.bp-linked .bp-symbol { display:grid; place-items:center; width:34px; height:34px; border-radius:9px; background:#ecf4ff; color:var(--bp-blue) }
.bp-linked .bp-variant { font-size:12px; font-weight:600; padding:2px 8px; border-radius:5px; background:#edf4ff; color:#175abd }
.bp-linked .bp-info .bp-actions { gap:8px }
.bp-linked .bp-info button.bp-refresh { padding:6px 8px }
.bp-linked .bp-source { gap:8px 24px; font-size:14px }
.bp-linked .bp-field { display:inline-flex; align-items:center; white-space:nowrap; gap:7px }
.bp-linked .bp-field b { font-weight:500; color:var(--bp-ink) }
.bp-linked .bp-field b, .bp-linked .bp-field b span { min-width:0; max-width:30ch; overflow:hidden; text-overflow:ellipsis }
.bp-linked .bp-field b:has(svg) { display:inline-flex; align-items:center; gap:5px }
.bp-linked .bp-field svg { flex:none }
.bp-linked .bp-field .bp-hash { font:13px ui-monospace,Consolas,monospace }
.bp-ui .bp-linked .bp-source details { margin:0 0 0 auto; border:none; padding:0 }
.bp-ui .bp-linked .bp-source summary { cursor:pointer; color:#1458be; font-size:13px; font-weight:500; list-style:none }
.bp-linked .bp-source summary::after { content:'⌄'; padding-left:6px }
.bp-linked .bp-source details[open] { flex-basis:100% }
.bp-linked .bp-source details[open] summary { text-align:right }
.bp-linked .bp-source details[open] summary::after { content:'⌃' }
.bp-linked .bp-details { border-radius:8px; background:#f5f7fb; padding:10px 14px; margin-top:8px; max-height:260px; overflow:auto }
.bp-linked .bp-details .bp-path { padding:0; background:transparent }
.bp-linked .bp-stages { padding-top:2px; gap:8px; font-size:13px }
.bp-linked .bp-stages > span:is(.bp-done,.bp-pending) { gap:8px; font-weight:500; flex:1 1 auto }
.bp-linked .bp-stages > span:is(.bp-done,.bp-pending)::before { width:17px; height:17px; display:grid; flex:none;
  place-content:center; border:1.5px solid #bdc9d9; border-radius:50%; box-sizing:border-box; font:700 11px/1 sans-serif }
.bp-ui .bp-linked .bp-stages > span.bp-done::before { content:'✓'; background:#12815f; color:white; border:0 }
.bp-linked .bp-stages > span:not(:last-child)::after { content:''; flex:1; min-width:15px; height:1px; background:#ced8e5; margin:0 5px }
.bp-linked .bp-stages > .bp-done:has(+.bp-done)::after { background:#82c8b2 }
.bp-linked .bp-stages > span:last-child { flex:0 1 auto }
.bp-ui .bp-linked .bp-burn { padding:16px 24px; background:#f7faff; border-top:1px solid #e2e9f4; gap:12px }
.bp-linked .bp-burn strong { color:#067050; font-size:14px }
.bp-linked .bp-burn .bp-actions { gap:12px }
.bp-linked .bp-burn button.bp-primary { padding:8px 16px; font-size:14px; font-weight:500 }
.bp-linked .bp-burn button.bp-secondary { background:none; color:#175abd; border-color:transparent }
.bp-linked .bp-line button { white-space:normal; overflow-wrap:anywhere }
@container (max-width:800px) {
  .bp-linked .bp-stages > span:not(:last-child)::after { display:none }
  .bp-linked .bp-stages > span:is(.bp-done,.bp-pending) { flex:0 1 auto }
  .bp-linked .bp-stages { gap:10px 16px }
  .bp-linked .bp-line .bp-actions { margin-left:0; justify-content:flex-start }
  .bp-linked .bp-transfer, .bp-ui .bp-linked .bp-burn { padding:16px }
}
`
