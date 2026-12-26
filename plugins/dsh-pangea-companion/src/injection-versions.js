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
  const rows = state.groups?.flat() || []
  const latest = rows.find(r => r.state === 'failed') || rows.find(r => r.state === 'running') || state.groups?.[1]?.[0] || rows[0]
  React.useEffect(() => {
    if (snapshot.data && !ongoing(snapshot.data)) { refresh(); settle(snapshot.data) }
  }, [snapshot.data, refresh])
  return h('div', { className: 'iw-receipt' },
    h('h3', { role: 'status' }, snapshot.error ? '撤回状态同步中断' : done ? '本次打桩已撤回' :
      ongoing(state) ? state.status === 'pushing' ? '正在推送撤回提交' : '正在重新合成' : '撤回未完成'),
    snapshot.error && h('div', { role: 'alert' }, snapshot.error, button(h, '重新读取', snapshot.retry)),
    h('small', null, id),
    state.repositories?.map(repo => h('div', { key: repo.repo_id, className: 'iw-fact' },
      h('span', null, repo.repo_id, ' / ', repo.branch),
      h('code', { title: repo.commit || '' }, repo.pushed ? '已确认 · ' + short(repo.commit) :
        repo.push_result === 'unconfirmed' ? '远端待确认' : '未推送'))),
    !done && (state.error || latest) && h('p', null, state.error || [latest.context, latest.subject, latest.message, latest.error].filter(Boolean).join(' · ')),
    !done && !ongoing(state) && h('p', null, '请核对各仓库的推送结果，重新预检后再操作。'))
}

function RollbackPlan({ React, plan, task }) {
  const h = React.createElement
  return h(React.Fragment, null,
    h('div', { className: 'iw-chain' },
      h('span', null, '当前分支'), deskIcon(h, 'arrow'),
      h('del', { title: task.id }, task.name || task.id), deskIcon(h, 'arrow'), h('b', null, '新提交')),
    plan.repositories.map(repo => h('div', { className: 'iw-scope', key: repo.repo_id },
      fact(h, repo.repo_id + ' / ' + repo.branch, short(repo.head)),
      h('div', null, repo.files.map(file => h('code', { key: file, style: { display: 'block' } }, file))))),
    h('div', { className: 'iw-keep' }, '保留', plan.preserved.length
      ? plan.preserved.map(item => h('span', { key: JSON.stringify([item.run_id, item.task_id]), title: item.run_id + ' / ' + item.task_id },
          item.name || item.task_id))
      : h('span', null, '无其他已记录任务'), h('span', null, '个人修改')),
    h('p', null, '仅撤回上述任务并推送至个人分支。', plan.repositories.length > 1 && '多仓分别推送，部分成功时请核对每个仓库。'))
}

function VersionAction({ React, action, scope, task, trace, visible, repo, refresh, onOpenBuild, onManage }) {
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
  const canPreview = !disabled && (!undo || Boolean(task.latest_pushed_build)) && (undo || Boolean(repo))
  return h('section', { className: 'iw-panel', 'aria-label': heading },
    h('h3', null, heading),
    undo && h('small', null, task.run_id, ' / ', task.id),
    undo && last && !plan && !pending && h(Progress, { key: last.build_id, React, scope: identity, initial: last, visible, refresh, settle: progress => setAnswer({ progress }) }),
    undo && !plan && !submitted && !pending && h('p', null, !task.latest_pushed_build ? '该任务没有已确认的推送记录。' :
      '按当前远端版本检查本次修改，只移除所选任务。未提交的本地文件保持原样。'),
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
    pending && h('p', { role: 'status' }, undo ? '正在核对个人分支和原始补丁…' :
      rebase ? '正在检查隔离仓库中的提交…' : '正在核对同步来源…'),
    error && h('p', { role: 'alert', className: 'iw-caution' }, error),
    h('div', { className: 'iw-bottom' },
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
    h(VersionAction, { ...props, key: JSON.stringify([action, repo]), action, repo, task })))
}
