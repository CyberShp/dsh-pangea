import { currentRollback } from './verification-activity.js'
import { BuildLink, injectionRequest, useInjectionRead } from './fault-injection-view.js'
import { deskIcon } from './verification-workspace-ui.js'
import { InjectionPoints, InjectionVersions } from './injection-versions.js'
import { IntranetBuild } from './intranet-build-view.js'
import { injectionStyle } from './injection-style.js'

const pages = { scene: '执行现场', changes: '桩点变更', pipeline: '内网构建', version: '版本管理' }
const join = (...parts) => parts.filter(Boolean).join(' · ')
const fileKey = (repo, file) => JSON.stringify([repo, file])
const pathName = path => path?.split('/').at(-1)
const button = (h, text, onClick, attrs) => h('button', { type: 'button', onClick, ...attrs }, text)
const failed = row => ['failed', 'issue'].includes(row?.state)
const menu = (h, name, keys, selected, choose) => h('div', { className: 'iw-menu', role: 'group', 'aria-label': name },
  keys.map(([id, label, hint]) => button(h, [h('span', { key: 'name' }, label), hint && h('small', { key: 'hint' }, hint)],
    () => choose(id), { key: id, 'aria-pressed': selected === id })))

function useDetail({ React, trace, scope, visible, reload }, view) {
  const { task, build, running } = trace
  const id = view === 'pipeline' ? build?.build_id : null
  return useInjectionRead(React, {
    query: { ...scope, view, run_id: task.run_id, task_id: task.id, ...(id ? { build_id: id } : {}) },
    visible: visible && (view !== 'pipeline' || Boolean(id)),
    reload: JSON.stringify([reload, task.updated_at, build?.updated_at, task.point_state?.build_id, task.latest_rollback?.status, running]),
    select: ({ detail }) => {
      if (detail?.run_id !== task.run_id || detail.task_id !== task.id || (id && detail.build_id !== id)) {
        throw new Error('任务已切换，请重新读取')
      }
      return detail
    },
    active: () => running, interval: 1800,
  })
}

function Timeline({ React, trace, visible, pin, setPin, selected, graphic, clock }) {
  const h = React.createElement
  const { logs } = trace
  const list = React.useRef(null)
  const [playing, play] = React.useState(false)
  const position = logs.findIndex(row => row.key === selected?.key)
  const next = logs[position + 1]
  const canPlay = position >= 0 && next && next.state !== 'running'
  React.useLayoutEffect(() => {
    const box = list.current
    const row = box?.querySelector('[aria-pressed=true]')
    if (!row || !visible) return
    const start = row.offsetLeft
    if (box.scrollLeft > start) box.scrollLeft = start
    else if (start + row.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = start + row.offsetWidth - box.clientWidth
  }, [position, selected?.key, visible])
  const seek = row => { play(false); setPin(row) }
  React.useEffect(() => {
    if (!playing) return
    if (trace.stale || !pin || !visible || !canPlay || document.visibilityState === 'hidden') { play(false); return }
    const stop = () => { if (document.visibilityState === 'hidden') play(false) }
    const timer = setTimeout(() => {
      if (failed(next) || document.visibilityState === 'hidden') play(false)
      if (document.visibilityState !== 'hidden') setPin(next)
    }, 1500)
    document.addEventListener('visibilitychange', stop)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', stop) }
  }, [playing, pin?.key, visible, next?.key, Boolean(canPlay), trace.stale])
  if (!logs.length) return null
  return h('div', { className: 'iw-track' },
    h('div', { className: 'iw-track-head' },
      h('b', null, '操作记录'), h('small', null, (position < 0 ? '历史快照' : position + 1) + ' / ' + logs.length),
      logs.length > 1 && button(h, playing ? '暂停' : '回放记录', () => {
        if (playing) return play(false)
        setPin(!pin || !canPlay ? logs[0] : selected)
        play(true)
      }, { disabled: trace.stale, title: '只回放当前窗口的操作记录，遇到异常自动暂停' }),
      button(h, '上一步', () => seek(logs[position - 1]), { disabled: position < 1 }),
      button(h, '下一步', () => seek(next), { disabled: position < 0 || !next })),
    h('div', { className: 'iw-rail', role: 'group', 'aria-label': '操作时间线', ref: list },
      logs.map(row => button(h, h(React.Fragment, null, graphic(h, row.state, 14),
        h('span', null, join(row.message, row.file && pathName(row.subject))), h('time', null, clock(row.at))),
      () => seek(pin?.key === row.key ? null : row), {
        key: row.key, className: 'ed-log', 'data-state': row.state, 'aria-pressed': selected?.key === row.key,
        title: join(row.label, row.context, row.subject, row.error), 'aria-label': join(row.label, row.context, row.message, row.subject, clock(row.at)),
      }))))
}

function Scene(props) {
  const { React, trace, pin, setPin, visible, phaseList, evidence, graphic, locate, onOpenBuild, setTab } = props
  const h = React.createElement
  const { current, logs, fault, task, model } = trace
  const match = pin && logs.find(row => row.key === pin.key)
  const selected = match || pin || current
  const tracking = !pin
  const label = !tracking ? '回到当前' : fault ? '保留首错' : trace.running ? '跟随最新' : '固定记录'
  const canLocate = selected?.file && selected.subject && selected.context && (!pin || match)
  return h('section', { className: 'ed-inspect', 'aria-label': '执行现场' },
    h('div', { className: 'ed-grid' },
      phaseList(h, trace, selected, pin, setPin),
      h('div', { className: 'iw-focus' },
        evidence(React, trace, selected, Boolean(pin && !match) || !visible),
        h('div', { className: 'iw-bottom' },
          selected && button(h, h(React.Fragment, null, graphic(h, pin ? 'follow' : 'pin', 14), label),
            () => setPin(tracking ? selected : null), { className: 'ed-follow', 'aria-pressed': tracking }),
          pin && fault && selected.key !== fault.key && button(h, '查看异常', () => setPin(null), { className: 'iw-caution' }),
          canLocate && button(h, '定位到桩点', () => locate(selected), { className: 'iw-primary' }),
          !canLocate && task.includable && !trace.build && onOpenBuild &&
            button(h, '选入出包', () => onOpenBuild({ run_id: task.run_id, task_id: task.id }), { className: 'iw-primary' }),
          !canLocate && currentRollback(task) && button(h, currentRollback(task).operation === 'restore' ? '查看恢复结果' : '查看撤回结果', () => setTab('version'), { className: 'iw-primary' }),
          !canLocate && trace.build && !currentRollback(task) && button(h, '查看构建记录', () => setTab('pipeline'), { className: 'iw-primary' }),
          !selected && model.message && h('small', null, model.message)))),
    h(Timeline, { ...props, selected }))
}

function Changes(props) {
  const { React, trace, evidence, selection, selectFile, setTab } = props
  const h = React.createElement
  const { logs } = trace
  const snapshot = useDetail(props, 'changes')
  const state = snapshot.data?.point_state
  const stale = Boolean(snapshot.error || (trace.task.point_state?.build_id && trace.task.point_state.build_id !== state?.build_id))
  // Don't show a previous success when returning to the scene after a failed recheck.
  React.useEffect(() => {
    if (trace.point_state && (snapshot.data || snapshot.error)) {
      props.setReview({ activity: trace.point_state, status: stale ? undefined : state?.recognition?.status })
    }
  }, [snapshot.data, snapshot.error, stale, trace.point_state, props.setReview])
  if (!snapshot.data && !snapshot.error && !selection && trace.task.point_state?.supported === false) {
    return h('div', { className: 'iw-panel', role: 'status' }, '正在核对原始补丁和桩点归属…')
  }
  const files = new Map()
  for (const entry of snapshot.data?.files || []) {
    files.set(fileKey(entry.repo_id, entry.path), { context: entry.repo_id, subject: entry.path, preview: entry.preview,
      file: true, points: entry.points, state: 'done', label: '隔离副本', message: entry.location ?
        '首处变更 · 第 ' + entry.location.line + ' 行　−' + entry.location.removed + '　+' + entry.location.added : '补丁变更已记录',
      note: !entry.preview ? '片段未展示，可在管理打桩中查看原始差异' : '' })
  }
  for (const row of logs) {
    if (!row.file) continue
    const key = fileKey(row.context, row.subject)
    const previous = files.get(key)
    if (row.stage === 1 && failed(row)) {
      files.set(key, { ...row, points: previous?.points })
      continue
    }
    files.set(key, { ...row, points: previous?.points, patch: row.preview ? row : previous?.patch ||
      (previous?.points && (previous.preview || previous.note) ? previous : null) })
  }
  const first = trace.current?.file && fileKey(trace.current.context, trace.current.subject)
  const key = selection || (files.has(first) ? first : files.keys().next().value)
  const row = files.get(key)
  const patch = row?.patch || row
  const items = [...files].map(([id, entry]) => [id, pathName(entry.subject), entry.context])
  const hasPoints = Boolean(state?.points?.length || state?.recognition)
  const showingFile = Boolean(selection && hasPoints)
  if (hasPoints && !showingFile) {
    const revision = JSON.stringify([props.scope, state.build_id, state.active_point_ids, state.withdrawn_point_ids,
      state.supported, state.recognition?.status])
    const whole = state.recognition?.status === 'blocked' && trace.task.latest_pushed_build && !currentRollback(trace.task)
    return h(React.Fragment, null,
      snapshot.error && h('div', { role: 'alert' }, snapshot.error, button(h, '重新读取', snapshot.retry)),
      h(InjectionPoints, { ...props, key: revision, state, retry: snapshot.retry, stale,
        showFile: (repo, path) => selectFile(fileKey(repo, path)) }),
      (files.size > 0 || whole) && h('div', { className: 'iw-bottom' },
        files.size > 0 && button(h, '查看原始补丁 · ' + files.size + ' 个文件', () => selectFile(key)),
        whole && button(h, '查看整任务撤回', () => setTab('version'))))
  }
  return h('div', { className: 'ed-grid' },
    menu(h, '涉及文件', items, key, selectFile),
    h('div', { className: 'iw-focus' },
      snapshot.error && h('div', { role: 'alert' }, snapshot.error, button(h, '重新读取', snapshot.retry)),
      showingFile && h('div', { className: 'iw-back' },
        button(h, h(React.Fragment, null, deskIcon(h, 'back', 15), '返回桩点'), () => selectFile(null)), '原始补丁 · 不含后续版本变更'),
      !row ? !snapshot.error && h('p', { role: 'status' }, !snapshot.data ? '正在读取补丁…' : selection ? '未找到精确匹配的仓库和文件' : '尚无文件操作或已保存的补丁') :
      h(React.Fragment, null,
        h('div', { className: 'iw-path' }, deskIcon(h, 'branch'), row.context, h('code', null, row.subject)),
        row.points?.length > 0 && h('div', { className: 'iw-points' }, '桩点　', row.points.join(' · ')),
        failed(row) && patch !== row && h('p', { className: 'iw-caution' }, join(row.error, row.conflict_line && '合成结果第 ' + row.conflict_line + ' 行', '下方为原始补丁')),
        evidence(React, trace, patch, false),
        h('div', { className: 'iw-bottom' }, button(h, '返回现场', () => setTab('scene')),
          trace.build && button(h, '查看构建记录', () => setTab('pipeline'), { className: 'iw-primary' })))))
}

function RegisterPackage({ React, scope, task, buildId, refresh, reload }) {
  const h = React.createElement
  const [name, setName] = React.useState('')
  const [checksum, setChecksum] = React.useState('')
  const [error, fail] = React.useState('')
  const [pending, wait] = React.useState(false)
  const lock = React.useRef(false)
  const package_id = name.trim()
  const package_sha256 = checksum.trim().toLowerCase()
  const invalid = package_sha256 && !/^[0-9a-f]{64}$/.test(package_sha256)
  const disabled = pending || invalid || (!package_id && !package_sha256)
  const submit = async event => {
    event.preventDefault()
    if (disabled || lock.current) return
    lock.current = true
    wait(true)
    fail('')
    try {
      const { task: saved } = await injectionRequest({ ...scope, action: 'verify', run_id: task.run_id,
        task_id: task.id, build_id: buildId, build: { build_id: buildId, package_id, package_sha256 } })
      if (saved?.id !== task.id || saved.run_id !== task.run_id || saved.build?.build_id !== buildId) {
        throw new Error('登记回执与当前构建不一致，请刷新核对。')
      }
      reload()
      refresh()
    } catch (e) {
      fail(e.message)
      lock.current = false
      wait(false)
    }
  }
  return h('form', { className: 'iw-register', 'aria-label': '登记新包', onSubmit: submit },
    h('label', null, '个人包名称或版本', h('input', { value: name, maxLength: 180, disabled: pending, autoComplete: 'off',
      placeholder: '填写本次构建的包标识，或只填下方校验值', onInput: e => setName(e.currentTarget.value) })),
    h('label', null, '包 SHA-256（可选）', h('input', { value: checksum, spellCheck: false, disabled: pending,
      placeholder: '64 位十六进制校验值', 'aria-invalid': !!invalid, onInput: e => setChecksum(e.currentTarget.value) })),
    invalid && h('span', { className: 'iw-caution' }, '请填写 64 位十六进制校验值。'),
    error && h('span', { role: 'alert', className: 'iw-caution' }, error),
    h('div', { className: 'iw-bottom' }, h('button', { type: 'submit', className: 'iw-primary', disabled },
      pending ? '正在登记…' : '登记新包')))
}

function Pipeline(props) {
  const { React, trace, onOpenBuild, onManage, onOpenLiveVerification, withdrawn, setTab, setPin } = props
  const h = React.createElement
  const { task, build, fault } = trace
  const [tab, set] = React.useState('manifest')
  const snapshot = useDetail(props, 'pipeline')
  const switchTab = next => {
    if (next === 'output') snapshot.retry()
    set(next)
  }
  const record = snapshot.data
  const titles = { manifest: '提交清单', run: '流水线', output: '构建产物' }
  const repos = record?.repositories || []
  const links = [...new Map([...(record?.pipeline_url ? [['已配置流水线', record.pipeline_url]] : []),
    ...repos.filter(repo => repo.pipeline_url).map(repo => [repo.repo_id, repo.pipeline_url])].map(([name, url]) => [url, name])).entries()]
  const points = task.point_state
  const ready = build?.status === 'pushed' && record?.status === 'pushed' && !currentRollback(task) && !trace.stale && !snapshot.error &&
    (!points?.build_id || points.build_id === record.build_id)
  const eligible = points?.eligible_case_keys
  const register = ready && points?.requires_rebuild && points.build_id === record.build_id &&
    task.latest_pushed_build?.build_id === record.build_id && props.visible && !trace.running
  const verify = ready && !points?.requires_rebuild && (!eligible || eligible.length > 0)
  return h('div', { className: 'ed-grid' },
    menu(h, '构建明细', Object.entries(titles), tab, switchTab),
    h('div', { className: 'iw-panel' }, h('h3', null, titles[tab]),
      snapshot.error && h('div', { role: 'alert' }, snapshot.error, button(h, '重新读取', snapshot.retry)),
      build && !record && !snapshot.error && h('p', null, '正在读取出包记录…'),
      !build && h('p', null, task.includable ? '补丁已就绪，尚未合成出包。' : '生成并验收补丁后可合成出包。'),
      withdrawn && h('p', { className: 'iw-caution' }, '本次打桩已撤回，以下为历史出包记录。'),
      points?.revised && !withdrawn && h('div', { className: 'iw-build-points' },
        h('b', null, points.requires_rebuild ? '桩点已变更，需重新构建' : '当前版本桩点'),
        h('span', null, '保留 ' + points.active_point_ids.length + ' 个 · ' + (points.requires_rebuild ? '新包登记后可核验 ' : '可核验 ') + eligible.length + ' 个用例'),
        points.affected_case_keys?.length > 0 && h('details', null,
          h('summary', null, '受影响用例 · ' + points.affected_case_keys.length), h('code', null, points.affected_case_keys.join('、'))),
        points.requires_rebuild && tab !== 'output' && h('p', null, '请按当前提交构建，在「构建产物」登记新包后再核验。')),
      record && h('small', null, record.build_id),
      record && tab === 'manifest' && h(React.Fragment, null,
        repos.map(repo => h('div', { key: repo.repo_id, className: 'iw-fact' },
          h('span', null, repo.repo_id, ' / ', repo.branch),
          h('code', { title: repo.commit || '' }, join(repo.commit?.slice(0, 10), repo.pushed ? '已推送' : '未确认推送')))),
        fault && fault.stage >= 2 && button(h, join('查看异常', fault.error), () => { setPin(fault); setTab('scene') }, { className: 'iw-caution' })),
      (tab === 'run' || (tab === 'output' && record)) && h(IntranetBuild, {
        key: JSON.stringify([props.scope, task.run_id, task.id, record?.build_id, tab]),
        React, scope: props.scope, record, visible: props.visible, reload: props.reload, output: tab === 'output',
        ready: ready && !withdrawn && !trace.running && !!record.skill?.request,
        onRegistered: () => { snapshot.retry(); props.refresh() },
      }),
      tab === 'run' && h(React.Fragment, null,
        ready && links.map(([url, name]) => h(BuildLink, {key:url, React, url, label:'打开' + name})),
        ready && !links.length && h('small', null, '未配置流水线地址'),
        ready && record.skill?.request && h('details', null, h('summary', null, '查看构建输入'), h('pre', null, JSON.stringify(record.skill.request, null, 2)))),
      tab === 'output' && register && h(RegisterPackage, {
        key: JSON.stringify([props.scope, task.run_id, task.id, record.build_id]),
        React, scope: props.scope, task, buildId: record.build_id, refresh: props.refresh, reload: snapshot.retry,
      }),
      record && tab === 'output' && !register && (record.package_id || record.package_sha256 ?
        h(React.Fragment, null,
          h('p', null, record.auto_job_id ? '已自动登记 · ' + record.auto_job_id : '人工登记', record.package_id && ' · ' + record.package_id),
          record.package_sha256 && h('details', null, h('summary', null, '包 SHA-256 · ' + record.package_sha256.slice(0, 12) + '…'),
            h('code', { style: { overflowWrap: 'anywhere' } }, record.package_sha256))) : h('p', null, '暂无该版本对应的产物记录。')),
      h('div', { className: 'iw-bottom' },
        onManage && button(h, '查看任务', () => onManage(task)),
        onOpenBuild && task.includable && !withdrawn && button(h, '合成出包', () => onOpenBuild({ run_id: task.run_id, task_id: task.id })),
        ready && tab === 'manifest' && button(h, '查看流水线', () => set('run'), { className: register ? '' : 'iw-primary' }),
        register && tab !== 'output' && button(h, '登记新包', () => switchTab('output'), { className: 'iw-primary' }),
        verify && tab === 'output' && onOpenLiveVerification && button(h, '选择核验环境', () => onOpenLiveVerification({
          mode: 'fault_injection', runId: task.run_id, faultInjectionTaskId: task.id, taskBuildId: record.build_id,
          name: '核验 · ' + (task.name || task.id),
        }), { className: 'iw-primary' }))))
}

export function EmptyPipelineSettings({ React, cwd, dataRoot, visible, reload }) {
  const h = React.createElement
  const [show, toggle] = React.useState(false)
  const scope = { ...(cwd ? { cwd } : {}), ...(dataRoot ? { data_root: dataRoot } : {}) }
  return h('div', { className: 'iw-desk' }, h('style', null, injectionStyle),
    h('div', { className: 'iw-panel' }, show
      ? h(IntranetBuild, { React, scope, visible, reload })
      : button(h, '配置内网构建', () => toggle(true), { className: 'iw-primary' })))
}

export function InjectionTabs(props) {
  const { React, trace, tab, setTab, onManage, cwd, dataRoot } = props
  const h = React.createElement
  const [selection, selectFile] = React.useState(null)
  const [review, setReview] = React.useState(null)
  const { task } = trace
  const id = React.useId()
  const scope = { ...(cwd ? { cwd } : {}), ...(dataRoot ? { data_root: dataRoot } : {}) }
  const locate = row => { selectFile(fileKey(row.context, row.subject)); setTab('changes') }
  const undo = currentRollback(task)
  const withdrawn = undo?.status === 'pushed' && !task.point_state?.active_point_ids?.length
  const recognition = tab === 'scene' && !trace.stale && trace.point_state &&
    (review?.activity === trace.point_state ? review.status : trace.point_state.recognition?.status)
  const action = undo?.operation === 'restore' ? '恢复' : '撤回'
  const part = { ...props, selection, selectFile, scope, locate, withdrawn, setReview }
  const View = { scene: Scene, changes: Changes, pipeline: Pipeline, version: InjectionVersions }[tab] || Scene
  const go = key => {
    if (key === 'changes' && tab !== key) selectFile(null)
    setTab(key)
  }
  return h('div', { className: 'iw-desk' }, h('style', null, injectionStyle),
    h('div', { className: 'iw-nav' },
      h('div', { role: 'tablist', 'aria-label': '打桩工作台' }, Object.entries(pages).map(([key, text]) =>
        button(h, text, () => go(key), {
          key, role: 'tab', id: id + key, 'aria-controls': id, 'aria-selected': tab === key, tabIndex: tab === key ? 0 : -1,
          onKeyDown: e => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const keys = Object.keys(pages)
            const i = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : (keys.indexOf(key) + (e.key === 'ArrowLeft' ? -1 : 1) + keys.length) % keys.length
            go(keys[i]); document.getElementById(id + keys[i])?.focus()
          },
        }))),
      recognition && button(h, h(React.Fragment, null, deskIcon(h, 'book', 15),
        recognition === 'verified' ? '已识别历史桩点归属' : '历史桩点归属未确认', deskIcon(h, 'next', 13)),
      () => go('changes'), { className: 'iw-origin', 'data-verified': recognition === 'verified' }),
      onManage && task.status !== 'unreadable' && button(h, '管理打桩', () => onManage(task), { className: 'ed-manage' })),
    undo && tab !== 'version' && tab !== 'scene' && !(tab === 'changes' && ['pushing', 'composing'].includes(undo.status)) &&
      button(h, withdrawn ? '已撤回 · 查看回执' : ['pushing', 'composing'].includes(undo.status) ? '正在' + action + ' · 查看进度' : action + '未完成 · 查看结果', () => setTab('version'), { className: 'iw-notice' }),
    h('div', { role: 'tabpanel', id, 'aria-labelledby': id + tab }, h(View, part)))
}
