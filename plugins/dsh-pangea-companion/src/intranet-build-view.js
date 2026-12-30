import { injectionRequest, useInjectionRead } from './fault-injection-view.js'
import { businessVersions, parameterDefaults, parameterDraft, ParameterFields, parameterStyle, submittedParameters } from './build-parameter-form.js'
import { deskIcon } from './verification-workspace-ui.js'
import { buildPackagesStyle, PackageTransfer, useBuildPackages } from './build-packages-view.js'

const operations = { start: '启动构建', status: '查询状态', artifacts: '读取产物', cancel: '取消构建（可选）' }
const phases = {
  submitting: '正在提交', queued: '排队中', running: '构建中', succeeded: '构建成功',
  failed: '构建失败', cancelled: '已取消', paused: '已暂停跟踪', mismatch: '回执不匹配', rejected: '已停止处理',
}
const tracking = job => ['submitting', 'queued', 'running'].includes(job?.state)
const join = (...values) => values.filter(Boolean).join(' · ')
const button = (h, label, onClick, disabled, primary = false) =>
  h('button', { type: 'button', onClick, disabled, className: primary ? 'iw-primary btn primary' : 'btn' }, label)
const validNumber = (value, min, max) => Number.isInteger(+value) && +value >= min && +value <= max

function defaults(provider, saved) {
  const values = {}
  for (const op of Object.keys(operations)) {
    const tool = provider?.kind === 'mcp' ? 'build_' + op : op
    if (provider?.tools.includes(tool)) values[op] = tool
  }
  return {
    provider_id: provider?.id || '', tools: values,
    poll_seconds: saved?.poll_seconds ?? 60, timeout_minutes: saved?.timeout_minutes ?? 180, allow_agent: false,
  }
}

function Settings({ React, config, busy, run, close }) {
  const h = React.createElement
  const { binding, revision, providers } = config
  const [draft, edit] = React.useState(() => binding || defaults(providers[0]))
  const [unbind, confirm] = React.useState(false)
  const [checked, check] = React.useState(false)
  const provider = providers.find(p => p.id === draft.provider_id)
  const update = patch => { edit({ ...draft, ...patch }); check(false); confirm(false) }
  const tools = Object.fromEntries(Object.entries(draft.tools).filter(([, value]) => value))
  const mapped = Object.values(tools)
  const fields = provider?.parameters || []
  const parameterInputs = parameterDefaults(fields, draft.parameter_defaults)
  const params = parameterDraft(fields, parameterInputs, !draft.allow_agent)
  const staticRules = provider?.main_package && !fields.some(field => field.key === 'build_variant')
  const rule = staticRules && draft.main_package
  const ruleField = (key, label) => {
    const single = provider.main_package[key] === 'string'
    return h('label', null, label, h(single ? 'input' : 'textarea', {
      'aria-label': label, disabled: busy, value: rule[key].join('\n'),
      ...(single ? { type: 'text', maxLength: 512 } : { rows: 2, placeholder: '每行一项' }),
      onInput: e => update({ main_package: { ...rule, [key]: e.currentTarget.value.split('\n') } }),
    }))
  }
  const available = provider && ['start', 'status', 'artifacts'].every(k => tools[k]) &&
    mapped.every(name => provider.tools.includes(name)) && mapped.length === new Set(mapped).size
  const valid = available && params.valid && validNumber(draft.poll_seconds, 5, 3600) && validNumber(draft.timeout_minutes, 1, 1440) &&
    (!rule || (provider?.main_package && rule.include.some(x => x.trim())))
  const submit = action => {
    if (!valid || busy) return
    const value = { provider_id: draft.provider_id, allow_agent: draft.allow_agent, tools, poll_seconds: +draft.poll_seconds, timeout_minutes: +draft.timeout_minutes }
    const patterns = entries => entries.map(x => x.trim()).filter(Boolean)
    if (fields.length) value.parameter_defaults = params.values
    if (rule) value.main_package = { variant: rule.variant, include: patterns(rule.include), exclude: patterns(rule.exclude) }
    check(false)
    return run(action, { revision, binding: value }, () => action === 'pipeline-check' ? check(true) : close())
  }
  const number = (key, label, min, max) => h('label', null, label, h('input', {
    type: 'number', 'aria-label': label, value: draft[key], min, max, step: 1, disabled: busy,
    'aria-invalid': !validNumber(draft[key], min, max), onInput: e => update({ [key]: e.currentTarget.value }),
  }), h('small', null, min + ' – ' + max))
  return h('section', { className: 'iw-register iw-ci-settings', 'aria-label': '构建设置' },
    h('label', null, '构建服务', h('select', { 'aria-label': '构建服务', value: draft.provider_id, disabled: busy,
      onChange: e => {
        // Replace instead of merging. An unrelated service cannot inherit
        // the current Skill's parameters, file selection rules or grants.
        edit(defaults(providers.find(p => p.id === e.currentTarget.value), draft))
        check(false)
        confirm(false)
      } },
    !provider && h('option', { value: draft.provider_id, disabled: true }, binding ? '原服务已不可用' : '未发现服务'),
    providers.map(p => h('option', { key: p.id, value: p.id }, join(p.kind === 'skill' ? 'Skill' : 'MCP', p.name))))),
    provider && h('small', null, provider.kind === 'skill' && provider.fetch
      ? '此 Skill 自带取包功能。取包方式可在「构建包获取」修改。' : '此服务不提供下载。如需取包，请在「构建包获取」指定独立 Skill。'),
    fields.length > 0 && h(React.Fragment, null,
      h('style', null, parameterStyle),
      h(ParameterFields, { React, title: '构建参数默认值', fields, draft: parameterInputs, errors: params.errors,
        note: draft.allow_agent ? 'Agent 自动启动时使用这些值，请补齐带 * 的参数。' : '手动构建可临时调整，带 * 的参数需在启动前填齐。',
        update: values => update({ parameter_defaults: values }),
        reset: () => update({ parameter_defaults: parameterDefaults(fields) }), disabled: busy })),
    staticRules && h('label', null, '主包变体', h('select', {
      'aria-label': '主包变体', disabled: busy, value: rule?.variant || '',
      onChange: e => update({ main_package: e.currentTarget.value
        ? { variant: e.currentTarget.value, include: [], exclude: [] } : undefined }),
    }, h('option', { value: '' }, '沿用平台规则'),
    ['debug','hitest','product','asan'].map(v => h('option', { key: v, value: v }, v)))),
    rule && h(React.Fragment, null,
      h('div', { className: 'iw-ci-fields' }, ruleField('include', '主包包含规则'), ruleField('exclude', '排除规则（可选）')),
      h('small', null, '按内网 Skill 的匹配语法填写，需唯一命中主包。仅对本次绑定生效，切换规则前请先完成在途构建。')),
    !providers.length && h('p', null, '请先在内网安装构建 Skill 或配置 MCP 服务，然后刷新服务列表。'),
    provider?.kind === 'mcp' && h('div', { className: 'iw-ci-fields' }, Object.entries(operations).map(([op, label]) =>
      h('label', { key: op }, label, h('select', { value: draft.tools[op] || '', 'aria-label': label + '工具', disabled: busy,
        onChange: e => update({ allow_agent: false, tools: { ...draft.tools, [op]: e.currentTarget.value } }) },
      h('option', { value: '' }, op === 'cancel' ? '不启用' : '选择工具'),
      provider.tools.map(name => h('option', { key: name, value: name }, name)))))),
    provider && !available && h('span', { className: 'iw-caution' }, '启动、查询和读取产物必须可用，各操作需使用不同工具。'),
    h('div', { className: 'iw-ci-fields' },
      number('poll_seconds', '轮询间隔（秒）', 5, 3600), number('timeout_minutes', '跟踪超时（分钟）', 1, 1440)),
    h('label', { className: 'iw-ci-consent' },
      h('input', { type: 'checkbox', checked: draft.allow_agent, disabled: busy || provider?.modelInvocable === false,
        onChange: e => update({ allow_agent: e.currentTarget.checked }) }), '允许当前工作区的 Agent 自动启动已推送出包的构建'),
    provider?.modelInvocable === false && h('small', null, '此 Skill 只允许手动执行。'),
    h('p', { className: 'iw-ci-warning' }, '构建可执行本机脚本或调用内网服务。请只绑定来源可信、已审查的 Skill 或 MCP。'),
    checked && h('span', { role: 'status' }, '连接检查通过，已核对服务与工具。未验证内网流水线是否可用。'),
    unbind && h('div', { className: 'iw-ci-warning' }, '确认解除当前工作区的绑定？此操作不会取消远端构建。'),
    h('div', { className: 'iw-ci-actions' },
      binding && button(h, unbind ? '确认解绑' : '解除绑定', () => unbind
        ? run('pipeline-bind', { revision, binding: null }, close) : confirm(true), busy),
      button(h, '取消', close, busy),
      button(h, '检查连接', () => submit('pipeline-check'), busy || !valid),
      button(h, '保存绑定', () => submit('pipeline-bind'), busy || !valid, true)))
}

const packageKey = (job, item) => JSON.stringify([
  job.build_id, job.request_id, job.job_id, item.package_id, item.artifact_ref, item.package_sha256,
])

function Receipt({ React, job, store, items, service }) {
  const h = React.createElement
  const progress = Number.isFinite(job.progress) && job.progress >= 0 && job.progress <= 100
  return h('div', { className: 'iw-ci-receipt', 'data-state': job.state },
    h('div', { className: 'iw-ci-line' },
      h('b', null, job.build_state === 'succeeded' && job.state !== 'succeeded'
        ? join('构建成功', tracking(job) ? '正在登记产物' : phases[job.state]) : phases[job.state]),
      h('span', null, join('第 ' + job.attempt + ' 次', job.provider, job.variant)),
      progress && h('span', null, job.progress + '%')),
    progress && h('progress', { value: job.progress, max: 100, 'aria-label': '构建进度' }),
    h('small', null, join(job.job_id ? '任务 ' + job.job_id : '请求 ' + job.request_id,
      job.updated_at && new Date(job.updated_at).toLocaleString())),
    job.message && h('span', null, join(job.error_code, job.message)),
    submittedParameters(h, job.parameters, service?.id === job.provider_id ? service?.parameters : undefined),
    job.checkout_status === 'unverified' && h('span', { className: 'iw-ci-warning' }, '平台仅提供 MANIFEST 检出记录。'),
    job.state === 'paused' && job.build_state !== 'succeeded' && h('p', null, '远端可能仍在构建。恢复跟踪将沿用本次请求。'),
    job.state === 'mismatch' && h('p', null, '该回执不可用于核验。请核对流水线实际使用的提交。'),
    job.artifacts?.map(item => {
      const key = packageKey(job, item)
      const local = items.get(key)
      return h('div', { key, className: 'iw-ci-artifact' },
        h('b', null, deskIcon(h, 'box', 16), item.package_id || '构建产物'),
        item.package_sha256 && h('code', null, 'SHA-256 · ' + item.package_sha256),
        item.artifact_ref && h('code', null, '产物引用 · ' + item.artifact_ref),
        local && h('div', { className: 'bp-ui' }, h(PackageTransfer, { key: local.id, React, item: local, store, compact: true })),
        !local && !store.error && h('small', null, store.data ? '未找到与本次构建匹配的取包记录。' : '正在读取取包状态…'))
    }),
    job.state === 'succeeded' && !job.message && h('span', null, job.registered ? '产物已自动登记' : '产物已归档，请核对当前任务的登记记录。'))
}

function useBuildConfig(React, scope, visible, reload) {
  return useInjectionRead(React, {
    query: { ...scope, view: 'pipeline-config' }, visible, reload,
    select: value => {
      if (!Array.isArray(value.providers) || typeof value.revision !== 'string') throw new Error('请刷新构建服务列表。')
      return value
    }, active: () => false,
  })
}

const fetchModes = { follow: '跟随构建 Skill', skill: '指定独立取包 Skill', manual: '仅人工放包' }
const fetchSkills = config => (config.fetch_providers || []).filter(p => p.kind === 'skill' && p.fetch)
const selectedFetch = config => fetchSkills(config).find(p => p.id === config.fetch_binding?.provider_id)

function bindingStatus(h, config) {
  const { binding, providers, fetch_binding } = config.data || {}
  const service = providers?.find(p => p.id === binding?.provider_id)
  const variant = binding?.parameter_defaults?.build_variant
  const download = fetch_binding?.mode === 'manual' ? '仅人工放包'
    : fetch_binding?.mode === 'skill' ? (selectedFetch(config.data) ? '独立 Skill 取包' : '取包 Skill 已不可用')
    : service?.fetch && binding?.fetch ? '支持取包' : '仅登记产物'
  return h('div', { className: 'iw-ci-status' },
    h('b', null, !config.data ? (config.error ? '读取失败' : '读取构建服务…') : !binding ? '未绑定构建服务'
      : service?.name || join(binding.provider, '已不可用')),
    binding && h('span', null, join(service?.kind === 'mcp' ? 'MCP' : service && 'Skill',
      variant ? '默认 ' + variant : binding.main_package?.variant, binding.allow_agent ? 'Agent 可启动' : '仅手动启动',
      service && download)))
}

function fetchStatus(h, config, editing) {
  if (!config.data) return h('b', null, config.error ? '读取失败' : '正在读取取包方式…')
  const { binding, providers, fetch_binding: saved } = config.data
  const mode = saved?.mode || 'follow'
  const build = providers.find(p => p.id === binding?.provider_id)
  const skill = selectedFetch(config.data)
  const summary = mode === 'manual' ? '网络下载已关闭，已有本地包仍可用。'
    : mode === 'skill' && !skill ? join(saved.provider, '取包 Skill 已不可用，请重新选择。')
    : mode === 'skill' ? join(skill.name, !binding && '待绑定构建服务')
    : !binding ? '待绑定构建服务'
    : !build ? '原构建服务已不可用，请检查自动构建绑定。'
    : build.fetch && binding.fetch ? build.name : '当前构建服务不支持下载，可指定独立取包 Skill。'
  return h('div', { className: 'iw-ci-status' }, editing && h('span', null, '当前生效'),
    h('b', null, fetchModes[mode]), h('span', null, summary))
}

function FetchSettings({ React, config, busy, run, close }) {
  const h = React.createElement
  const { fetch_binding: saved, revision } = config
  const [mode, setMode] = React.useState(saved?.mode || 'follow')
  const [id, select] = React.useState(saved?.provider_id || '')
  const skills = fetchSkills(config)
  const selected = skills.find(p => p.id === id)
  const valid = mode === 'skill' ? !!selected : mode === 'follow' || mode === 'manual'
  const submit = () => {
    if (!valid || busy) return
    const fetch_binding = mode === 'skill' ? { mode, provider_id: id } : { mode }
    return run('pipeline-fetch-bind', { revision, fetch_binding }, close)
  }
  return h('section', { className: 'iw-ci-settings', 'aria-label': '取包设置' },
    h('div', { className: 'iw-ci-fields' },
      h('label', null, '取包方式', h('select', { 'aria-label': '取包方式', value: mode, disabled: busy,
        onChange: e => setMode(e.currentTarget.value) },
      Object.entries(fetchModes).map(([key, label]) => h('option', { key, value: key }, label)))),
      mode === 'skill' && h('label', null, '取包 Skill', h('select', { 'aria-label': '取包 Skill', value: id,
        disabled: busy || !skills.length, onChange: e => select(e.currentTarget.value) },
      !selected && h('option', { value: id, disabled: true }, id ? '原取包 Skill 已不可用' : '请选择取包 Skill'),
      skills.map(p => h('option', { key: p.id, value: p.id }, p.name))))),
    h('small', null, mode === 'manual' ? '保存后停止排队和正在下载的任务。可在「构建包管理」打开人工放包目录。'
      : mode === 'follow' ? '使用构建服务自带的取包功能。若服务不支持下载，只登记构建产物。'
      : skills.length ? '切换取包技能会停止原下载。保存后可对同一构建包点「重新取包」继续。'
      : '未发现支持取包的 Skill。请先在「Skills」选择「安装为构建或取包技能」，再刷新列表。'),
    h('div', { className: 'iw-ci-actions' }, button(h, '取消', close, busy),
      button(h, '保存取包方式', submit, busy || !valid, true)))
}

// Both panels share one workspace revision. Keep only one draft open so
// saving a fetch choice cannot overwrite an unsaved build configuration.
export function BuildBindingPanel({ React, scope, visible = true }) {
  const h = React.createElement
  const [editing, edit] = React.useState('')
  const [pending, wait] = React.useState('')
  const [error, fail] = React.useState('')
  const lock = React.useRef(false)
  const panel = React.useRef(null)
  React.useEffect(() => {
    if (editing && visible) panel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [editing, visible])
  const workspace = { cwd: scope.cwd, ...(scope.data_root ? { data_root: scope.data_root } : {}) }
  const config = useBuildConfig(React, workspace, visible && !!scope.cwd)
  const busy = Boolean(pending) || !visible
  React.useEffect(() => {
    if (!visible || !scope.cwd) return
    const refresh = event => {
      if (event.detail?.source !== 'build' && !lock.current) config.retry()
    }
    window.addEventListener('pangea-bindings-changed', refresh)
    return () => window.removeEventListener('pangea-bindings-changed', refresh)
  }, [visible, scope.cwd])
  const run = async (action, input, done) => {
    if (lock.current || busy) return
    lock.current = true
    config.stop()
    wait(action)
    fail('')
    try {
      const result = await injectionRequest({ ...workspace, action, ...input })
      if (action === 'pipeline-bind' || action === 'pipeline-fetch-bind') {
        if (result.revision) config.publish({ ...config.data, revision: result.revision, binding: result.binding,
          fetch_binding: result.fetch_binding ?? config.data.fetch_binding })
        window.dispatchEvent(new window.CustomEvent('pangea-bindings-changed', { detail: { source: 'build' } }))
      }
      done()
    } catch (e) {
      fail(e.message || '操作未确认，请先刷新构建服务。')
    } finally {
      config.retry()
      wait('')
      lock.current = false
    }
  }
  const card = (id, title, hint, refresh, status, label, Form) => {
    const active = editing === id
    const disabled = busy || (!!editing && !active)
    const message = active ? error || config.error : !editing && config.error
    return h('section', { ref: active ? panel : null, className: 'panel build-bindings', 'aria-label': title },
      h('header', null, h('div', null, h('h2', null, title), h('p', null, hint)),
        scope.cwd && button(h, refresh, () => { fail(''); config.retry() }, disabled)),
      !scope.cwd ? h('p', null, '请选择工作区后设置' + title + '。') :
        h('div', { className: 'iw-ci-line' }, status(h, config, active),
          !active && config.data && button(h, label, () => { fail(''); edit(id) }, disabled || !!config.error)),
      message && h('p', { className: 'iw-caution', role: 'alert' }, message),
      active && config.data && h(Form, { key: config.data.revision, React, config: config.data,
        busy: busy || !!config.error, run, close: () => { fail(''); edit('') } }),
      active && pending && h('span', { role: 'status' }, pending === 'pipeline-check' ? '正在检查连接…' : '正在保存绑定…'))
  }
  return h('div', { className: 'settings-groups' },
    card('build', '打桩自动构建', '为当前工作区选择一个构建 Skill 或 MCP 服务。', '刷新服务列表',
      bindingStatus, config.data?.binding ? '修改绑定' : '选择构建服务', Settings),
    card('fetch', '构建包获取', '在「设置 → 构建包管理」设置下载目录和是否自动下载主包。', '刷新取包列表',
      fetchStatus, '修改取包方式', FetchSettings))
}

// The host owns CI polling. This page only reads the persisted
// receipts. Mutations address the exact build and latest request on screen.
export function IntranetBuild({ React, scope, record, output, ready, visible, reload, onRegistered, onOpenBindings }) {
  const h = React.createElement
  const [pending, wait] = React.useState('')
  const [error, fail] = React.useState('')
  const [confirm, ask] = React.useState(null)
  const lock = React.useRef(false)
  const config = useBuildConfig(React, scope, visible && !output, reload)
  const { binding, providers, revision } = config.data || {}
  const service = providers?.find(p => p.id === binding?.provider_id)
  // An Agent can start the first attempt while the operator is on this page.
  const watchFirst = Boolean(ready && service && binding?.allow_agent)
  const target = record && { run_id: record.run_id, task_id: record.task_id, build_id: record.build_id }
  const history = useInjectionRead(React, {
    query: { ...scope, ...target, view: 'pipeline-jobs' }, visible: visible && !!record,
    reload: JSON.stringify([reload, watchFirst]),
    select: ({ jobs }) => {
      if (!Array.isArray(jobs) || jobs.some(job => job.build_id !== target.build_id || !job.request_id || !Object.hasOwn(phases, job.state))) {
        throw new Error('构建记录与当前出包不一致，请重新读取。')
      }
      return jobs
    }, active: jobs => tracking(jobs[0]) || (watchFirst && !jobs.length), interval: 4000,
  })
  const [job, ...past] = history.data || []
  const attempts = history.data?.filter(entry => entry.artifacts?.length).map(entry => entry.request_id) || []
  const store = useBuildPackages(React, {
    scope, visible: visible && !!record && !!attempts.length, buildId: record?.build_id, reload: JSON.stringify([reload, attempts]),
  })
  const items = new Map(store.data?.packages.map(item => [packageKey(item, item), item]))
  const registered = job?.state === 'succeeded' && job.job_id
  React.useEffect(() => {
    if (registered && job?.registered !== false && record?.auto_job_id !== registered) onRegistered?.()
  }, [registered])
  const busy = Boolean(pending) || !visible
  const run = async (action, input) => {
    if (lock.current || busy) return
    lock.current = true
    history.stop()
    wait(action)
    fail('')
    ask(null)
    try {
      const result = await injectionRequest({ ...scope, action, ...input })
      const current = result.job
      if (!current?.request_id || current.build_id !== target.build_id || !Object.hasOwn(phases, current.state) ||
          (action !== 'pipeline-start' && current.request_id !== input.request_id)) {
        throw new Error('操作回执与当前构建不一致，请刷新核对。')
      }
      history.publish([current, ...history.data.filter(row => row.request_id !== current.request_id)])
    } catch (e) {
      fail(e.message || '操作未确认，请先刷新记录。')
    } finally {
      history.retry()
      wait('')
      lock.current = false
    }
  }
  const active = tracking(job)
  const paused = job?.state === 'paused'
  const fields = service?.parameters || []
  const baseline = parameterDefaults(fields, binding?.parameter_defaults)
  // Polls can replace the response objects every few seconds. Keep edits
  // scoped to this delivery, binding revision and predecessor request.
  const draftKey = JSON.stringify([scope, target, service?.id, revision, job?.request_id])
  const [draft, edit] = React.useState(null)
  const prior = job?.provider_id === service?.id ? job?.parameters : null
  const values = draft?.key === draftKey ? draft.values : prior ?? baseline
  const params = parameterDraft(fields, values)
  const operate = op => {
    if (op === 'start' && !params.valid) return
    return run('pipeline-' + op, { ...target, request_id: job?.request_id || '',
      ...(op === 'start' && { revision, ...(fields.length && { parameters: params.values }) }) })
  }
  const blocked = busy || !!(config.error || history.error) || !binding || !service || !history.data || !ready
  const action = confirm && confirm.id === job?.request_id && confirm.revision === revision && confirm.state === job.state &&
    (confirm.action !== 'cancel' || job.can_cancel) && confirm.action
  const prompt = action => ask({ action, id: job.request_id, state: job.state, revision })
  const revise = values => { ask(null); edit({ key: draftKey, values }) }
  const refresh = () => { fail(''); ask(null); config.retry(); history.retry(); store.retry() }
  const failure = history.error || config.error
  return h('section', { className: 'iw-ci', 'aria-label': output ? '自动构建产物' : '自动构建' },
    (!output || history.data?.some(row => row.parameters)) && h('style', null, parameterStyle),
    !output && h('div', { className: 'iw-ci-line' }, deskIcon(h, 'cable'),
      bindingStatus(h, config),
      button(h, '刷新状态', refresh, busy),
      onOpenBindings && button(h, '前往流程绑定', onOpenBindings, busy, !binding)),
    failure && h('div', { className: 'iw-caution', role: 'alert' }, failure, button(h, '重新读取', refresh, busy)),
    record && !history.data && !history.error && h('p', null, '正在读取构建记录…'),
    !!attempts.length && h('style', null, buildPackagesStyle),
    !!attempts.length && store.error && h('div', { role: 'alert', className: 'iw-caution' },
      store.error, button(h, '刷新构建包', store.retry, busy || store.busy)),
    !output && businessVersions(h, record),
    job && h(Receipt, { React, job, store, items, service }),
    record && !output && h(React.Fragment, null,
      !ready && h('p', null, '仅能为已确认推送的当前版本启动构建。'),
      fields.length > 0 && history.data && !active && !paused && ready && h(ParameterFields, {
        React, fields, draft: values, errors: params.errors, disabled: blocked,
        title: job ? '重新构建参数' : '本次构建参数', update: revise, reset: () => revise(baseline),
        note: prior && draft?.key !== draftKey ? '已沿用上次提交的参数。临时调整仅对本次构建生效。' : '临时调整仅对本次构建生效。',
      }),
      action && h('p', { className: 'iw-ci-warning' }, action === 'cancel'
        ? '将请求取消远端任务 ' + job.job_id + '，最终状态以流水线回执为准。' : '将用同一份提交清单再次启动构建。已有登记包或核验记录时，新产物仅存入历史。'),
      h('div', { className: 'iw-ci-actions' },
        action ? h(React.Fragment, null,
          button(h, '返回', () => ask(null), busy),
          button(h, action === 'cancel' ? '确认取消构建' : '确认重新构建', () => operate(action), blocked || (action === 'start' && !params.valid), true)) :
        h(React.Fragment, null,
          (active || paused) && job.job_id && job.can_cancel && button(h, '取消构建', () => prompt('cancel'), blocked),
          active && job.job_id && button(h, '刷新进度', () => operate('refresh'), blocked),
          paused && button(h, '恢复跟踪', () => operate('resume'), blocked, true),
          !active && !paused && binding && button(h, job ? '重新构建' : '启动构建',
            () => job ? prompt('start') : operate('start'), blocked || !params.valid, true)))),
    pending && h('span', { role: 'status' }, '正在等待回执…'),
    error && h('span', { role: 'alert', className: 'iw-caution' }, error),
    past.length > 0 && h('details', null, h('summary', null, '历史构建与产物 · ' + past.length),
      past.map(row => h(Receipt, { key: row.request_id, React, job: row, store, items, service }))))
}
