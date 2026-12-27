// Loaded by the product settings page. Only the Desktop bridge touches the file
// system, launches a server or resolves an environment variable.
export function createExtensionSettings(React, icon) {
  const h = React.createElement
  const scopes = [['analysis', '分析执行器'], ['assistant', '讨论助手']]
  const sources = { managed: '自定义', builtin: '内置', local: '本地目录' }
  const message = error => String(error?.message || error || '操作失败，请重试。')
    .replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '')
  const alert = text => text && h('p', { role: 'alert', className: 'ext-error' }, text)
  const note = text => h('p', { className: 'settings-form-note' }, text)
  const pairs = values => Object.entries(values ?? {}).map(([key, value]) => `${key}=${value}`).join('\n')

  const environmentApi = '/api/pangea-companion/environments'
  const targetNames = { host: '测试主机', array: '存储阵列' }

  async function listSshEnvironments() {
    try {
      const response = await fetch(environmentApi + '?ssh_targets=1', { redirect: 'error', signal: AbortSignal.timeout(8000) })
      if (!response.ok) return null
      const { ssh_targets, environments } = await response.json()
      if (Array.isArray(ssh_targets)) {
        return ssh_targets.filter(item => item.targets?.length && item.targets.every(kind => Object.hasOwn(targetNames, kind)))
          .map(({ id, name, updatedAt, targets }) => ({ id, name, updatedAt, targets }))
      }
      // An older Companion can authorize only an entire saved record. Never
      // invent narrower choices that its gateway could silently widen.
      return environments.map(env => ({
        id: env.id, name: env.name, updatedAt: env.updated_at || '', legacy: true,
        targets: Object.keys(targetNames).filter(kind => env[kind]?.ip),
      })).filter(item => item.targets.length)
    } catch {
      return null
    }
  }

  async function checkSshTarget(selected, kind) {
    try {
      const response = await fetch(environmentApi, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selected.legacy ? { action: 'test', endpoint: { environment_id: selected.id, kind } }
          : { action: 'test_ssh_target', environmentId: selected.id, environmentUpdatedAt: selected.updatedAt, kind }),
      })
      if (response.ok && (await response.json()).result?.connected === true) return targetNames[kind] + '已连接'
    } catch { /* Never render raw SSH errors, which may include connection details. */ }
    return targetNames[kind] + '连接失败，请在设备管理中检查连接'
  }

  function parsePairs(text, label) {
    const result = Object.create(null)
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      const split = line.indexOf('=')
      const key = line.slice(0, split).trim()
      const value = line.slice(split + 1).trim()
      if (split < 1 || !key || !/^(?:Bearer )?\$\{[A-Za-z_][A-Za-z_0-9]{0,127}\}$/.test(value)) {
        throw new Error(label + '每行填写一项，值仅支持 ${NAME} 或 Bearer ${NAME}。')
      }
      if (Object.hasOwn(result, key)) throw new Error(label + '中有重复的名称。')
      result[key] = value
    }
    return result
  }

  function ServerEditor({ server, busy, onCancel, onSave }) {
    const [draft, setDraft] = React.useState(() => ({
      name: server?.name ?? '', transport: server?.transport ?? 'stdio',
      command: server?.command ?? '', args: server?.args?.join('\n') ?? '',
      env: pairs(server?.env), url: server?.url ?? '', headers: pairs(server?.headers),
    }))
    const [error, setError] = React.useState('')
    const local = draft.transport === 'stdio'
    const field = (key, label, hint, props = {}, tag = 'input', ...options) =>
      h('label', { className: 'ext-field' }, label,
        h(tag, {
          name: key, 'aria-label': label, value: draft[key], disabled: busy,
          onChange: event => { setDraft({ ...draft, [key]: event.target.value }); setError('') },
          ...props,
        }, ...options), hint && h('span', { className: 'settings-form-note' }, hint))
    const submit = async event => {
      event.preventDefault()
      if (busy) return
      setError('')
      try {
        const connection = local ? {
          command: draft.command.trim(),
          args: draft.args === '' ? [] : draft.args.split(/\r?\n/),
          env: parsePairs(draft.env, '环境变量'),
        } : { url: draft.url.trim(), headers: parsePairs(draft.headers, '请求头') }
        const next = {
          name: draft.name.trim(), transport: draft.transport, ...connection,
          analysis: server?.analysis ?? false, assistant: server?.assistant ?? false,
        }
        await onSave({ type: 'saveServer', server: next, ...(server ? { previousName: server.name } : {}) })
      } catch (failure) {
        setError(message(failure))
      }
    }
    return h('form', { className: 'panel ext-editor', onSubmit: submit, autoComplete: 'off' },
      h('h3', null, server ? '编辑 MCP 服务' : '添加 MCP 服务'),
      h('div', { className: 'ext-fields' },
        field('name', '服务名称', '使用 1–32 个英文字母、数字、下划线或短横线。', {
          required: true, autoFocus: true, maxLength: 32, placeholder: '例如 docs',
        }),
        field('transport', '连接方式', '', {}, 'select',
          h('option', { value: 'stdio' }, '本地进程 · stdio'),
          h('option', { value: 'streamable-http' }, '远程服务 · Streamable HTTP'))),
      local
        ? h(React.Fragment, null,
            field('command', '启动命令', '只填可执行文件名或完整路径。测试和启用会运行程序，请确认来源可信。', {
              required: true, placeholder: '例如 node',
            }),
            field('args', '启动参数', '每行一个参数，含空格的路径无需加引号。请勿填写密钥。', {
              rows: 3, placeholder: '例如 C:\\Tools\\mcp-server.mjs',
            }, 'textarea'),
            field('env', '环境变量', '每行填写一项，使用系统环境变量引用。', {
              rows: 2, placeholder: 'API_KEY=${DOCS_API_KEY}',
            }, 'textarea'))
        : h(React.Fragment, null,
            field('url', '服务地址', '不要在地址中填写账号、密码、查询参数或片段。分析执行器需支持 HTTP MCP。', {
              type: 'url', required: true, placeholder: 'https://example.com/mcp',
            }),
            field('headers', '请求头', '每行填写一项，使用系统环境变量引用。', {
              rows: 3, placeholder: 'Authorization=Bearer ${DOCS_TOKEN}',
            }, 'textarea')),
      alert(error),
      h('div', { className: 'ext-footer' },
        note(server ? '保存后保留现有的启用范围。' : '新服务默认关闭。保存后可测试连接并选择启用范围。'),
        h('div', { className: 'ext-actions' },
          h('button', { type: 'button', className: 'btn', onClick: onCancel, disabled: busy }, '取消'),
          h('button', { type: 'submit', className: 'btn primary', disabled: busy }, busy ? '保存中…' : '保存服务'))))
  }

  return function ExtensionSettings({ section, bridge }) {
    const mcp = section === 'mcp'
    const title = mcp ? 'MCP 服务' : 'Skills 管理'
    const [snapshot, setSnapshot] = React.useState(null)
    const [pending, setPending] = React.useState('load')
    const [error, setError] = React.useState(null)
    const [editor, setEditor] = React.useState(null)
    const [removing, setRemoving] = React.useState(null)
    const [detail, setDetail] = React.useState(null)
    const [tests, setTests] = React.useState(new Map())
    const [environments, setEnvironments] = React.useState([])
    const [sshResult, setSshResult] = React.useState('')
    const ssh = mcp && snapshot?.ssh
    const saved = ssh && environments?.find(item => item.id === ssh.environmentId)
    const selected = saved && saved.updatedAt === ssh.environmentUpdatedAt ? saved : null
    const stale = ssh?.environmentId && !selected
    const locked = React.useRef(false)
    const supported = ['listExtensions', 'changeExtensions', mcp ? 'testExtensionServer' : 'readExtensionSkill']
      .every(method => typeof bridge?.[method] === 'function')

    // Avoid overlapping writes against one revision, including repeated clicks
    // before React has rendered the disabled controls.
    async function run(key, operation, item) {
      if (locked.current) return
      locked.current = true
      setPending(key)
      setError(null)
      try {
        await operation()
      } catch (failure) {
        if (key === 'saveServer') throw failure
        setError({ item, text: message(failure) })
      } finally {
        locked.current = false
        setPending('')
      }
    }
    const reload = () => run('load', async () => {
      const next = await bridge.listExtensions()
      setSnapshot(next)
      setSshResult('')
      if (mcp && next.ssh) setEnvironments(await listSshEnvironments())
      setTests(new Map())
      setDetail(null)
      setRemoving(null)
    })
    React.useEffect(() => {
      if (supported) void reload()
    }, [bridge, supported])
    const change = (action, item) => run(action.type, async () => {
      const next = await bridge.changeExtensions({ ...action, revision: snapshot.revision })
      setSnapshot(next)
      setRemoving(null)
      if (action.type !== 'setScope') setDetail(null)
      if (action.type === 'setSshEnvironment') setSshResult('')
      if (action.type === 'saveServer' || action.type === 'removeServer') {
        setEditor(null)
        const updated = new Map(tests)
        updated.delete(action.previousName || action.name)
        setTests(updated)
      }
    }, item)
    const test = item => run('test:' + item.name, async () => {
      const updated = new Map(tests)
      updated.delete(item.name)
      setTests(updated)
      const { tools } = await bridge.testExtensionServer(item.name)
      setTests(new Map(updated).set(item.name, tools))
    }, item)
    const showSkill = item => run('detail:' + item.path, async () => {
      if (detail?.path === item.path) return setDetail(null)
      setDetail({ path: item.path, text: await bridge.readExtensionSkill(item.path) })
    }, item)
    const action = (label, onClick, style = '', glyph, props = {}) => h('button', {
      type: 'button', className: ('btn ' + style).trim(), onClick, disabled: Boolean(pending), ...props,
    }, glyph && icon(glyph), label)
    const toggle = (item, [scope, label]) => {
      const kind = item === ssh ? 'ssh' : mcp ? 'server' : 'skill'
      const name = item === ssh ? 'liveverify' : item.name
      const unavailable = item === ssh ? !selected : item.error
      return h('button', {
        key: scope, type: 'button', className: 'ext-switch', role: 'switch',
        'aria-checked': item[scope], 'aria-label': (item === ssh ? 'SSH MCP' : name) + ' · ' + label,
        disabled: Boolean(pending) || Boolean(unavailable && !item[scope]),
        onClick: () => change({ type: 'setScope', kind, name, scope, enabled: !item[scope] }, item),
      }, h('span', { className: 'ext-track', 'aria-hidden': true }), label)
    }
    const testSsh = () => run('testSsh', async () => {
      setSshResult('')
      const results = []
      // Both roles of a paired record share one verification lock.
      for (const kind of selected.targets) results.push(await checkSshTarget(selected, kind))
      setSshResult(results.join(' · '))
    }, ssh)
    const sshCard = () => h('div', { className: 'ext-list panel' },
      h('article', { className: 'ext-item settings-groups', 'aria-label': 'SSH MCP' },
        h('div', { className: 'ext-main' },
          h('div', { className: 'ext-copy' },
            h('div', { className: 'ext-heading' }, h('h3', null, 'SSH MCP'), h('span', { className: 'badge' }, '内置')),
            note('真机核验自动使用 liveverify。分析执行器和讨论助手需分别启用。')),
          h('div', { className: 'ext-scopes' }, scopes.map(scope => toggle(ssh, scope)))),
        h('div', { className: 'ext-main', style: { alignItems: 'flex-end' } },
          h('label', { className: 'ext-field ext-copy', style: { flexBasis: '260px' } }, 'SSH 设备连接',
            h('select', {
              'aria-label': 'SSH 环境', value: stale ? '!stale' : ssh.environmentId,
              title: selected ? selected.name + ' · ' + selected.targets.map(kind => targetNames[kind]).join('、') : undefined,
              disabled: Boolean(pending) || (!environments?.length && !ssh.environmentId),
              onChange: event => {
                const environmentId = event.target.value
                const environmentUpdatedAt = environments?.find(item => item.id === environmentId)?.updatedAt || ''
                change({ type: 'setSshEnvironment', environmentId, environmentUpdatedAt }, ssh)
              },
            },
            h('option', { value: '' }, '未选择连接'),
            stale && h('option', { value: '!stale', disabled: true }, saved ? saved.name + ' · 配置已更新' : '原环境不可用'),
            environments?.map(env => h('option', { key: env.id, value: env.id },
              env.name + ' · ' + env.targets.map(kind => targetNames[kind]).join('、') + (env.targets.length === 2 ? '（双端）' : '') + ' · ' + env.id.slice(-8))))),
          action(pending === 'testSsh' ? '测试中…' : '测试 SSH 连接', testSsh, '', null, { disabled: Boolean(pending) || !selected })),
        pending === 'load' ? note('正在读取设备连接…')
          : !environments ? alert('无法读取 SSH 设备连接，请刷新重试。')
          : stale && saved ? alert('SSH 配置已更新，请重新选择连接后启用。')
          : stale ? alert('原环境已删除或设备绑定已变更，请重新选择连接后启用。')
          : !environments.length ? note('请先在「环境管理」中添加主机或阵列的 SSH 连接，再刷新此页。')
          : note('仅授权所选主机或阵列。选择双端会同时授权两端，切换连接将关闭两个开关。'),
        sshResult && h('p', { role: 'status', className: 'settings-form-note' }, sshResult),
        error?.item === ssh && alert(error.text)))

    const renderItem = item => {
      const writable = mcp || item.source === 'managed'
      const tools = mcp && tests.get(item.name)
      const expanded = !mcp && detail?.path === item.path
      const summary = mcp ? item.transport === 'stdio' ? item.command : item.url : item.description
      const badge = mcp ? item.transport === 'stdio' ? 'stdio' : 'HTTP' : sources[item.source]
      const testPending = pending === 'test:' + item.name
      const readPending = pending === 'detail:' + item.path
      return h('article', { className: 'ext-item', key: mcp ? item.name : item.path, 'aria-label': item.name },
        h('div', { className: 'ext-main' },
          h('div', { className: 'ext-copy' },
            h('div', { className: 'ext-heading' }, h('h3', null, item.name), h('span', { className: 'badge' }, badge)),
            h('p', { className: mcp ? 'settings-form-note mono' : 'settings-form-note' }, summary),
            alert(item.error)),
          writable && h('div', { className: 'ext-scopes' }, scopes.map(scope => toggle(item, scope))),
          h('div', { className: 'ext-actions' },
            mcp ? action(testPending ? '测试中…' : '测试连接', () => test(item))
              : action(readPending ? '读取中…' : expanded ? '收起内容' : '查看内容', () => showSkill(item), '', null,
                  { 'aria-expanded': expanded, disabled: Boolean(pending) || Boolean(item.error) }),
            mcp && action('编辑', () => { setEditor({ server: item }); setRemoving(null); setError(null) }, 'ghost'),
            writable && action('移除', () => { setRemoving(item.name); setError(null) }, 'ghost danger'))),
        tools && h('details', { className: 'ext-tools', open: true },
          h('summary', null, `测试成功 · ${tools.length} 个工具`),
          h('div', { className: 'ext-tool-list' }, tools.map(tool => h('code', { key: tool }, tool)))),
        expanded && h('div', { className: 'ext-preview' }, note(item.path), h('pre', { tabIndex: 0 }, detail.text)),
        writable && removing === item.name && h('div', { className: 'ext-confirm', role: 'group', 'aria-label': '确认移除' },
          h('p', null, `移除“${item.name}”？`, mcp ? '将删除此服务的配置。' : '仅移除导入的副本，原目录会保留。'),
          h('div', { className: 'ext-actions' },
            action('取消', () => setRemoving(null)), action('确认移除', () => change({ type: mcp ? 'removeServer' : 'removeSkill', name: item.name }, item), 'danger'))),
        error?.item === item && alert(error.text))
    }

    const managed = mcp ? snapshot?.servers : snapshot?.skills.filter(item => item.source === 'managed')
    const readonly = mcp ? [] : snapshot?.skills.filter(item => item.source !== 'managed')
    const add = () => mcp
      ? action('添加服务', () => { setEditor({}); setError(null); setRemoving(null) }, 'primary', 'Plus')
      : action(pending === 'importSkill' ? '导入中…' : '导入技能', () => change({ type: 'importSkill' }), 'primary', 'FolderOpen')
    return h('section', { className: 'ext-settings', 'aria-label': title, 'aria-busy': Boolean(supported && pending) },
      h('header', { className: 'settings-section-head' },
        h('div', null,
          h('h2', null, title),
          note('更改对新建分析任务和讨论助手的下一轮对话生效。')),
        supported && !editor && h('div', { className: 'ext-actions' },
          action('刷新', reload), Boolean(managed?.length) && add())),
      !supported ? h('section', { className: 'panel' }, note('当前环境不支持扩展管理。请使用支持此功能的 PANGEA Desktop。'))
        : editor ? h(ServerEditor, { server: editor.server, busy: Boolean(pending), onCancel: () => setEditor(null), onSave: change })
        : h(React.Fragment, null,
            !error?.item && alert(error?.text),
            !snapshot && pending && h('p', { role: 'status' }, '正在读取配置…'),
            snapshot && h('div', { className: 'settings-groups' },
              ssh && sshCard(),
              h('div', { className: 'ext-list panel' },
                managed.length ? managed.map(renderItem)
                  : h('div', { className: 'settings-empty' },
                      h('div', { className: 'settings-brand-icon' }, icon(mcp ? 'Plug' : 'BookOpen')),
                      h('h3', null, mcp ? '尚未添加自定义 MCP 服务' : '尚未导入自定义技能'),
                      h('p', null, mcp ? '连接本地程序或 HTTP 服务，测试连接后即可查看工具列表。'
                        : '选择包含 SKILL.md 的可信文件夹。导入后会保留原文件，两个开关默认关闭。'),
                      add()))),
            Boolean(managed?.length) && note(mcp
              ? '测试自定义服务时会启动本地程序或访问远程服务，仅获取工具列表。工具能否使用还取决于执行器的支持情况。'
              : '导入时选择包含 SKILL.md 的文件夹。仅导入可信技能，启用前请检查内容。'),
            Boolean(readonly?.length) && h('section', { className: 'ext-readonly' },
              h('h3', null, '内置与本地技能'),
              note('这些技能按原有方式加载，仅供查看。要单独控制本地技能，可导入自定义副本。'),
              h('div', { className: 'ext-list panel' }, readonly.map(renderItem)))))
  }
}
