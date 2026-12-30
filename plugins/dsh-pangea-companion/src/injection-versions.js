import { waitMark } from './verification-motion.js'
import { currentRollback } from './verification-activity.js'
import { injectionRequest, useInjectionRead } from './fault-injection-view.js'
import { deskIcon } from './verification-workspace-ui.js'

const controls = [
  ['rollback', '撤回本次打桩', 'undo'], ['sync', '同步基线', 'refresh'],
  ['rebase', 'Rebase', 'branch'], ['clear', '清除全部桩', 'minus'],
]
const ongoing = row => ['composing', 'pushing'].includes(row?.status)
const short = value => value?.slice(0, 10)
const button = (h, text, click, disabled = false) => h('button', { type: 'button', className: 'iw-primary', onClick: click, disabled }, text)
const fact = (h, name, value) => h('div', { className: 'iw-fact' }, h('span', null, name), h('code', null, value || '—'))

function Progress({ React, scope, initial, refresh, visible, settle }) {
  const h = React.createElement
  const id = initial.build_id
  const snapshot = useInjectionRead(React, {
    query: { ...scope, view: 'rollback-status', build_id: id }, visible,
    select: ({ progress }) => {
      if (progress?.build_id !== id) throw new Error('撤回记录不匹配')
      return progress
    }, active: ongoing,
  })
  const state = snapshot.data || initial
  const done = state.status === 'pushed'
  const verb = actionLabel(state.operation || initial.operation)
  const count = (state.point_ids || initial.point_ids)?.length
  const complete = count ? '已' + verb + ' ' + count + ' 个桩点' : '本次打桩已撤回'
  const rows = state.groups?.flat() || []
  const latest = rows.find(r => r.state === 'failed') || rows.find(r => r.state === 'running') || state.groups?.[1]?.[0] || rows[0]
  React.useEffect(() => {
    if (snapshot.data && !ongoing(snapshot.data)) { refresh(); settle(snapshot.data) }
  }, [snapshot.data, refresh])
  return h('div', { className: 'iw-receipt' },
    h('h3', { role: 'status' }, waitMark(h, snapshot.error ? 'error' : ongoing(state) ? 'working' : done ? 'success' : null), snapshot.error ? verb + '状态同步中断' : done ? complete :
      ongoing(state) ? state.status === 'pushing' ? '正在推送' + verb + '提交' : '正在重新合成' : verb + '未完成'),
    snapshot.error && h('div', { role: 'alert' }, snapshot.error, button(h, '重新读取', snapshot.retry)),
    h('small', null, id),
    state.repositories?.map(repo => h('div', { key: repo.repo_id, className: 'iw-fact' },
      h('span', null, repo.repo_id, ' / ', repo.branch),
      h('code', { title: repo.commit || '' }, repo.pushed ? '已确认 · ' + short(repo.commit) :
        repo.push_result === 'unconfirmed' ? '远端待确认' : '未推送'))),
    !done && (state.error || latest) && h('p', null, state.error || [latest.context, latest.subject, latest.message, latest.error].filter(Boolean).join(' · ')),
    !done && !ongoing(state) && h('p', null, '请核对各仓库的推送结果，重新预检后再操作。'))
}

function scopeFiles(h, plan) {
  return plan.repositories.map(repo => h('div', { className: 'iw-scope', key: repo.repo_id },
    fact(h, repo.repo_id + ' / ' + repo.branch, short(repo.head)),
    h('div', null, repo.files.map(file => h('code', { key: file, style: { display: 'block' } }, file)))))
}

const actionLabel = operation => operation === 'restore' ? '恢复' : '撤回'
function pointLabels(points) {
  const counts = new Map()
  for (const point of points) {
    const name = point.name || point.id
    counts.set(name, (counts.get(name) || 0) + 1)
  }
  return new Map(points.map(({ name, id }) => [id, counts.get(name) > 1 ? name + ' · ' + id : name || id]))
}

function PointPlan({ React, points, plan, disabled, confirm, cancel }) {
  const h = React.createElement
  const verb = actionLabel(plan.operation)
  const labels = pointLabels(points)
  const namesFor = ids => ids.map(id => labels.get(id) || id).join('、')
  const selected = new Set(plan.point_ids)
  const retained = plan.active_point_ids.filter(id => !selected.has(id))
  const cases = plan.affected_case_keys || []
  return h('section', { className: 'iw-panel iw-point-plan', 'aria-label': '核对桩点范围' },
    h('h3', null, '确认' + verb + ' ' + selected.size + ' 个桩点'),
    h('div', { className: 'iw-chain' }, h(plan.operation === 'restore' ? 'b' : 'del', null, namesFor(plan.point_ids)),
      deskIcon(h, 'arrow'), h('span', null, '变更后保留 ' + plan.active_point_ids.length + ' 个桩点')),
    retained.length > 0 && fact(h, '保留桩点', namesFor(retained)),
    plan.shared_files?.length > 0 && fact(h, plan.operation === 'withdraw' ? '保留共享代码' : '共用代码', plan.shared_files.join('、')),
    cases.length > 0 && fact(h, '受影响用例', cases.join('、')),
    scopeFiles(h, plan),
    h('div', { className: 'iw-keep' }, '保留', h('span', null, '个人修改'),
      plan.preserved?.map(item => h('span', { key: JSON.stringify([item.run_id, item.task_id]) }, item.name || item.task_id))),
    h('p', null, '将以新提交推送至个人分支，变更后需要重新构建。', plan.repositories.length > 1 && '多仓逐个推送，部分成功时请核对每个仓库。'),
    h('div', { className: 'iw-bottom' },
      h('button', { type: 'button', onClick: cancel }, '取消'),
      button(h, '确认' + verb + '并推送', confirm, disabled)))
}

// Never let a legacy server's task-wide preview authorize a point operation.
function checkPointPlan(plan, operation, ids, points) {
  const selected = new Set(ids)
  const expected = points.filter(p => selected.has(p.id) ? operation === 'restore' : p.active)
  const sameSet = (rows, values) => Array.isArray(rows) && rows.length === values.size &&
    new Set(rows).size === values.size && rows.every(id => values.has(id))
  if (!plan?.confirm_token || plan.operation !== operation || !sameSet(plan.point_ids, selected) ||
      !sameSet(plan.active_point_ids, new Set(expected.map(p => p.id))) || !plan.repositories?.length) {
    throw new Error('桩点范围与预览不一致，请刷新任务后重试。')
  }
}

function Ownership({ React, result, labels, stale, reason }) {
  const h = React.createElement
  const { status, confirmed, total, evidence, cached } = result
  const verified = status === 'verified'
  const caption = h('span', { role: 'status' },
    deskIcon(h, verified && !stale ? 'checked' : 'book', 16),
    h('b', null, stale ? '上次识别结果' : verified ? '已识别历史桩点归属' : '暂不能按桩点操作'),
    total > 0 && h('span', null, '已确认 ' + confirmed + ' / ' + total))
  return h('div', { className: 'iw-ownership', 'data-verified': verified && !stale },
    evidence?.length ? h('details', null,
      h('summary', null, caption, h('span', null, '识别依据', deskIcon(h, 'next', 14))),
      h('div', { className: 'iw-basis' },
        h('span', null, cached ? '沿用历史补丁的识别记录' : '根据历史补丁识别'),
        evidence.map(({ id, basis, shared }) => h('div', { key: id },
          h('b', { title: id }, labels.get(id) || id), h('span', null, basis, shared && ' · 共享代码'))))) : caption,
    !verified && h('div', null, result.reason || reason || '历史补丁无法确认每处修改的归属。'))
}

export function InjectionPoints({ React, trace, scope, visible, refresh, state, retry, stale, showFile, setTab }) {
  const h = React.createElement
  const { task } = trace
  const { points = [], active_point_ids: active = [], withdrawn_point_ids: removed = [], recognition } = state
  const labels = pointLabels(points)
  const [chosen, select] = React.useState([])
  const [plan, preview] = React.useState(null)
  const [error, fail] = React.useState('')
  const [pending, wait] = React.useState(false)
  const [progress, setProgress] = React.useState(null)
  const lock = React.useRef(false)
  const identity = { ...scope, run_id: task.run_id, task_id: task.id }
  const last = progress || (ongoing(task.latest_rollback) && task.latest_rollback)
  const disabled = !visible || stale || pending || trace.stale || trace.running || ongoing(last) || task.status === 'unreadable'
  const blocked = !state.supported || !state.build_id || (recognition && recognition.status !== 'verified')
  const changed = state.revised && state.requires_rebuild
  const restoring = chosen.length > 0 && removed.includes(chosen[0])
  const execute = async (operation, ids, token) => {
    if (disabled || blocked || lock.current || !ids.length) return
    lock.current = true
    wait(true)
    fail('')
    preview(null)
    try {
      const result = await injectionRequest({ ...identity, action: 'rollback', operation, point_ids: ids,
        ...(token && { confirm_token: token }) })
      if (token) {
        if (!result.progress?.build_id) throw new Error('未收到变更编号，请先刷新并核对个人分支。')
        setProgress(result.progress)
        select([])
        refresh()
      } else {
        checkPointPlan(result.plan, operation, ids, points)
        preview(result.plan)
      }
    } catch (e) {
      fail(e.message)
      refresh()
      retry()
    } finally {
      lock.current = false
      wait(false)
    }
  }
  if (plan) return h(PointPlan, { React, plan, points, disabled: disabled || blocked, cancel: () => preview(null),
    confirm: () => execute(plan.operation, plan.point_ids, plan.confirm_token) })
  if (last) return h('section', { className: 'iw-panel', 'aria-label': '桩点变更进度' },
    h(Progress, { key: last.build_id, React, scope: identity, initial: last, visible, refresh,
      settle: result => { setProgress(result); retry() } }),
    !ongoing(last) && h('div', { className: 'iw-bottom' },
      button(h, '返回桩点', () => { setProgress(null); retry(); refresh() })))
  return h('section', { className: 'iw-panel iw-point-panel', 'aria-label': '桩点清单' },
    h('div', { className: 'iw-point-head' },
      h('h3', null, '任务桩点'),
      points.length > 0 && h('span', null, state.build_id ? '当前 ' + active.length + ' · 已撤回 ' + removed.length : points.length + ' 个'),
      chosen.length ? h(React.Fragment, null,
        h('button', { type: 'button', disabled: pending, onClick: () => select([]) }, '取消选择'),
        button(h, (restoring ? '预览恢复' : '预览撤回') + ' · ' + chosen.length,
          () => execute(restoring ? 'restore' : 'withdraw', chosen), disabled)) :
        changed && h('button', { type: 'button', className: 'iw-rebuild', onClick: () => setTab('pipeline') },
          '待重新构建', deskIcon(h, 'next', 14))),
    error && h('p', { role: 'alert', className: 'iw-caution' }, error),
    pending && h('p', { role: 'status' }, waitMark(h), '正在核对个人分支和共享代码…'),
    recognition && h(Ownership, { React, result: recognition, labels, stale: stale || trace.stale, reason: state.reason }),
    blocked && (!recognition || recognition.status === 'verified') &&
      h('p', null, state.reason || (state.build_id ? '缺少可验证的修改归属，请在版本管理中查看整任务操作。' : '个人分支推送确认后可按桩点操作。')),
    h('div', { className: 'iw-point-list' }, points.map(point => {
      const { id, active, path, repo_id: repo, shared, case_keys: cases } = point
      const name = labels.get(id)
      const picked = chosen.includes(id)
      const other = chosen.length > 0 && (restoring ? active : !active)
      const verb = active ? '撤回' : '恢复'
      return h('div', { key: id, className: 'iw-point', 'data-picked': picked },
        h('input', { type: 'checkbox', checked: picked, 'aria-label': '选择桩点 ' + name, disabled: disabled || blocked || other,
          title: other ? '撤回和恢复需分开选择' : id,
          onChange: () => select(picked ? chosen.filter(key => key !== id) : [...chosen, id]) }),
        h('div', { className: 'iw-point-ident' },
          h('b', { title: id }, point.name || id),
          shared && h('span', { className: 'iw-shared', title: '多个桩点共用代码，后端将重新核对保留范围' }, deskIcon(h, 'link', 13), '共享'),
          h('small', { title: cases?.join('、') }, name !== id && id, name !== id && cases?.length > 0 ? ' · ' : '', cases?.length ? cases.length + ' 个用例' : '')),
        h('button', { type: 'button', className: 'iw-point-file', title: repo + ' / ' + path, disabled: !path || pending || chosen.length > 0,
          'aria-label': '查看原始文件变更 ' + name, onClick: () => showFile(repo, path) },
          h('span', null, path || repo), deskIcon(h, 'next', 14)),
        h('span', { className: 'iw-point-state', 'data-present': Boolean(active && state.build_id) },
          !state.build_id ? '待推送' : active ? '已推送' : '已撤回'),
        h('button', { type: 'button', className: 'iw-point-action', 'aria-label': verb + '桩点 ' + name,
          disabled: disabled || blocked || chosen.length > 0, onClick: () => execute(active ? 'withdraw' : 'restore', [id]) }, verb))
    })))
}

function RollbackPlan({ React, plan, task }) {
  const h = React.createElement
  return h(React.Fragment, null,
    h('div', { className: 'iw-chain' },
      h('span', null, '当前分支'), deskIcon(h, 'arrow'),
      h('del', { title: task.id }, task.name || task.id), deskIcon(h, 'arrow'), h('b', null, '新提交')),
    scopeFiles(h, plan),
    h('div', { className: 'iw-keep' }, '保留', plan.preserved.length
      ? plan.preserved.map(item => h('span', { key: JSON.stringify([item.run_id, item.task_id]), title: item.run_id + ' / ' + item.task_id },
          item.name || item.task_id))
      : h('span', null, '无其他已记录任务'), h('span', null, '个人修改')),
    plan.affected_case_keys?.length > 0 && fact(h, '受影响用例', plan.affected_case_keys.join('、')),
    h('p', null, '仅撤回上述任务并推送至个人分支。', plan.repositories.length > 1 && '多仓分别推送，部分成功时请核对每个仓库。'))
}

function VersionAction({ React, action, scope, task, trace, visible, repo, refresh, onOpenBuild, onManage, setTab, selectFile }) {
  const h = React.createElement
  const [answer, setAnswer] = React.useState(null)
  const [error, setError] = React.useState('')
  const [pending, wait] = React.useState(false)
  const lock = React.useRef(false)
  const undo = action === 'rollback'
  const sync = action === 'sync'
  const clear = action === 'clear'
  const rebase = action === 'rebase'
  const disabled = trace.stale || trace.running || pending || ongoing(task.latest_rollback) || task.status === 'unreadable'
  const identity = { ...scope, run_id: task.run_id, task_id: task.id }
  const last = answer?.progress || currentRollback(task)
  const plan = undo ? answer?.plan : answer?.rebase
  const execute = async confirm => {
    if (lock.current || disabled || (confirm && !sync && !plan?.confirm_token)) return
    lock.current = true
    wait(true)
    setError('')
    setAnswer(null)
    try {
      const result = await injectionRequest({
        ...(undo ? identity : { ...scope, repo_id: repo }),
        action: sync ? confirm ? 'sync-prepare' : 'sync-check' : action,
        ...(confirm && !sync ? { confirm_token: plan.confirm_token } : {}),
      })
      setAnswer(result)
      if (result.progress) refresh()
    } catch (reason) {
      setError(reason.message)
      refresh()
    } finally {
      lock.current = false
      wait(false)
    }
  }
  const heading = undo ? '撤回本次打桩' : sync ? '同步基线' : rebase ? 'Rebase 预检' : '按仓库清除全部桩'
  const info = answer?.sync
  const submitted = ongoing(last) || last?.status === 'pushed'
  const points = task.point_state
  const single = points?.supported && points?.build_id
  const canPreview = !disabled && (!undo || Boolean(task.latest_pushed_build)) && (undo || Boolean(repo))
  return h('section', { className: 'iw-panel', 'aria-label': heading },
    h('h3', null, heading),
    undo && h('small', null, task.run_id, ' / ', task.id),
    undo && last && !plan && !pending && h(Progress, { key: last.build_id, React, scope: identity, initial: last, visible, refresh, settle: progress => setAnswer({ progress }) }),
    undo && !plan && !submitted && !pending && h('p', null, !task.latest_pushed_build ? '该任务没有已确认的推送记录。' :
      '将撤回当前任务' + (single ? '的全部 ' + points.active_point_ids.length + ' 个有效桩点' : '的全部桩点') + '。未提交的本地文件保持原样。'),
    undo && plan && h(RollbackPlan, { React, plan, task }),
    rebase && !plan && h('p', null, '检查个人分支的提交、同步来源和冲突。重放结果只写入隔离分支。'),
    rebase && plan && h(React.Fragment, null,
      fact(h, '个人分支', plan.branch + ' · ' + short(plan.head)),
      fact(h, '同步来源', plan.sync_branch + ' · ' + short(plan.source_head)),
      fact(h, '待重放 / 已发布', plan.commits + ' / ' + plan.published),
      plan.result_ref && fact(h, '隔离分支', plan.result_ref),
      plan.result_repo && h('details', null, h('summary', null, '隔离仓库位置'), h('code', null, plan.result_repo)),
      plan.result_commit && fact(h, '结果提交', plan.result_commit),
      h('p', { role: 'status', className: plan.status === 'blocked' ? 'iw-caution' : '' }, plan.message)),
    sync && (info ? h(React.Fragment, null,
      fact(h, '个人分支', info.remote_branch + ' · ' + short(info.personal_commit)),
      fact(h, '同步来源', info.sync_branch + ' · ' + short(info.source_commit)),
      info.base_commit && fact(h, '隔离基线', short(info.base_commit)),
      h('p', { role: 'status' }, info.error || (info.status === 'ready' ? '隔离副本已同步' : '来源分支有 ' + info.behind + ' 条待同步提交')))
      : h('p', null, '把来源分支合入隔离副本，保留个人提交。不会切换分析目录或推送远端。')),
    clear && h('p', { className: 'iw-caution' }, '这会移除所选仓库上所有已记录的桩，包括其他任务。请在合成出包中核对仓库及分支，再单独确认。'),
    pending && h('p', { role: 'status' }, waitMark(h), undo ? '正在核对个人分支和原始补丁…' :
      rebase ? '正在检查隔离仓库中的提交…' : '正在核对同步来源…'),
    error && h('p', { role: 'alert', className: 'iw-caution' }, error),
    h('div', { className: 'iw-bottom' },
      undo && points?.build_id && !plan && !pending && !ongoing(last) &&
        h('button', { type: 'button', onClick: () => { selectFile(null); setTab('changes') } },
          !single ? '查看桩点归属' : points.withdrawn_point_ids.length ? '选择桩点恢复' : '按桩点选择'),
      clear ? onOpenBuild && button(h, '选择清理范围', () => onOpenBuild({ run_id: task.run_id, task_id: task.id }), disabled) :
      plan?.confirm_token ? h(React.Fragment, null,
        h('button', { type: 'button', onClick: () => setAnswer(null) }, '取消'),
        button(h, undo ? '确认撤回并推送' : '确认在隔离分支 Rebase', () => execute(true), disabled)) :
      (!undo || !submitted) && button(h, pending ? '正在处理…' : undo ? '预览撤回范围' : sync ? '检查更新' : '预检 Rebase', () => execute(false), !canPreview),
      info && !['ready', 'conflict'].includes(info.status) && button(h, '同步到隔离副本', () => execute(true), disabled),
      undo && !task.latest_pushed_build && onManage && h('button', { type: 'button', onClick: () => onManage(task) }, '查看任务')))
}

export function InjectionVersions(props) {
  const { React, trace } = props
  const h = React.createElement
  const { task } = trace
  const [action, select] = React.useState('rollback')
  const [chosen, choose] = React.useState('')
  const repos = [...new Set(task.repo_ids || [])]
  const repo = repos.includes(chosen) ? chosen : repos[0]
  const scoped = action === 'sync' || action === 'rebase'
  return h('div', { className: 'ed-grid' },
    h('div', { className: 'iw-menu', role: 'group', 'aria-label': '版本操作' },
      controls.map(([id, name, icon]) => h('button', { type: 'button', key: id, 'aria-pressed': action === id,
        onClick: () => select(id) }, deskIcon(h, icon), name, id === 'rebase' && h('small', null, '高级')))),
    h('div', null, scoped && (repos.length > 1 ? h('select', { 'aria-label': '版本操作仓库', value: repo,
      onChange: e => choose(e.target.value) }, repos.map(id => h('option', { key: id, value: id }, id))) :
      h('div', { className: 'iw-repo' }, repo || '没有关联的仓库')),
    h(VersionAction, { ...props, key: JSON.stringify([action, repo, props.scope, task.point_state?.build_id]), action, repo, task })))
}
