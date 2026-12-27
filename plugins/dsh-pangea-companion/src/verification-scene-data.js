const list = value => Array.isArray(value) ? value.filter(v => v && typeof v === 'object') : []
const roles = ['target', 'control']
const sources = ['manual', 'lldp', 'lacp', 'arp', 'mac', 'dual_marker', 'tcpdump', 'counter']
const letter = v => typeof v === 'string' && /^[A-D]$/.test(v) ? v : ''
const link = v => ['UP', 'DOWN'].includes(v) ? v : '未知'
const safeTime = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : ''

// Bind a query only to a unique, explicitly selected interface. An SSH login,
// a route lookup, a compound command or a shared bond cannot identify a wire.
export function queriedPort(target, command) {
  if (typeof command !== 'string' || /[\r\n]/.test(command)) return
  const host = target === 'host' && /^(?:ip (?:addr|link) show (?:dev )?|ethtool )([\w.:-]{1,64})$/.exec(command)
  const array = target === 'array' && /^anytest show port ([A-D]\.IOM\d+\.P\d+)$/.exec(command)
  return host?.[1] || array?.[1]
}

export function queryPath(network, target, command) {
  const port = queriedPort(target, command)
  if (!network?.paths || !port) return
  const matches = roles.filter(role => {
    const path = network.paths[role]
    if (!path) return false
    return target === 'host' ? (path.host_physical_nic || path.host_nic) === port : path.array_port === port
  })
  return matches.length === 1 ? matches[0] : undefined
}

export function receiptLocation(task, entry) {
  const network = task.environment?.network
  const role = entry.state === 'running' ? entry.query_path : !entry.blocked && entry.kind === 'exec' &&
    queryPath(network, entry.target, entry.command)
  const path = roles.includes(role) ? network?.paths?.[role] : null
  const controller = entry.target === 'array' && path && letter(path.controller)
  return { ...(path && { query_path: role }), ...(controller && { controller }) }
}

// Never return the environment object itself: credentials, addresses, free-form
// wiring notes and raw probe output have no place on the polling route.
export function verificationScene(task, transcript, brief, complete = false) {
  const env = task.environment
  const network = env?.network
  const receipts = new Map()
  const devices = {}
  const name = value => brief(value, 56)
  const text = value => brief(value, 180)
  const entries = list(transcript)
  for (const row of entries) {
    if (!['preflight', 'preparing', 'learning', 'running', 'worker', 'cleanup', 'post_check'].includes(row.phase)) continue
    if (row.session_id != null && row.session_id !== task.id) continue
    if (typeof row.command_id !== 'string' || !/^[\w.-]{1,40}$/.test(row.command_id) || brief(row.command_id) !== row.command_id) continue
    receipts.set(row.command_id, receipts.has(row.command_id) ? null : row)
  }
  const refs = ids => [...new Set(ids.filter(id => receipts.get(id)))].slice(0, complete ? receipts.size : 12)
  const paths = []
  for (const role of roles) {
    const path = network?.paths?.[role]
    if (!Array.isArray(path?.link_indices) || !path.link_indices.length || path.link_indices.length > 64) continue
    const wires = []
    let last = network.host?.name || network.array?.name
    const end = item => ({ kind: item.role, device: name(item.device), port: name(item.role === 'array' ?
      path.array_port || item.port : item.nic || item.port), model: name(item.device_model) })
    for (const i of path.link_indices) {
      const cable = Number.isSafeInteger(i) && network.links?.[i]
      if (!cable?.a || !cable.b || !last || ![cable.a.device, cable.b.device].includes(last)) break
      const [a, b] = cable.a.device === last ? [cable.a, cable.b] : [cable.b, cable.a]
      if (![a, b].every(p => ['host', 'switch', 'array'].includes(p.role) &&
        (p.role === 'switch' || network[p.role]?.name === p.device))) break
      last = b.device
      const ev = cable.evidence
      wires.push({ a: end(a), b: end(b),
        source: sources.includes(ev?.source) ? ev.source : '',
        strength: ['manual', 'candidate', 'observed'].includes(ev?.strength) ? ev.strength : '',
        checked_at: safeTime(ev?.checked_at), stale: ev?.stale === true })
    }
    if (wires.length !== path.link_indices.length || network.array && last !== network.array.name && network.host) continue
    paths.push({ role, wires })
  }
  for (const target of ['host', 'array']) {
    const saved = network?.[target] || env?.device_selection?.[target]
    const wired = paths.flatMap(p => p.wires.flatMap(w => [w.a, w.b])).find(e => e.kind === target)
    if (!saved && !env?.[target + '_ip'] && !(target === 'array' && task.has_array) &&
      ![...receipts.values(), ...list(task.activity)].some(r => r?.target === target)) continue
    devices[target] = { name: name(saved?.name), model: wired?.model || '', login: letter(saved?.login_controller) }
  }

  const pre = task.preflight
  const cleanup = task.cleanup
  const net = cleanup?.network_check
  const readings = list(net?.rows).filter(r => ['host', 'array'].includes(r.target) && ['ips', 'link'].includes(r.field))
    .slice(0, 64).map(r => {
      const ids = key => refs(Array.isArray(net[key]) ? net[key] : []).filter(id => receipts.get(id).target === r.target)
      return { target: r.target, port: name(r.port), roles: roles.filter(k => Array.isArray(r.roles) && r.roles.includes(k)),
        field: r.field, status: ['changed', 'unchanged'].includes(r.status) ? r.status : 'unknown',
        ...(r.field === 'link' && { before: link(r.before), after: link(r.after) }),
        before_ids: ids('before_command_ids'), after_ids: ids('command_ids') }
    })

  const facts = []
  const add = (label, value, state, ids, detail = '', expected = '', key = '') => {
    facts.push({ label, value, state, ids: refs(ids), detail: text(detail), expected: text(expected), key: name(key) })
  }
  if (typeof pre?.ok === 'boolean') {
    const checks = list(pre.checks)
    add('预检', pre.ok ? '通过' : '未通过', pre.ok ? 'done' : 'failed',
      [...checks.filter(c => c.ok === false).map(c => c.command_id), ...checks.map(c => c.command_id),
        ...(Array.isArray(pre.command_ids) ? pre.command_ids : [])], !pre.ok && pre.error)
  }
  const targets = new Map(list(task.targets).map(t => [t.target_key, t]))
  const results = task.mode === 'case' ? task.case_results : task.confirmed_verdicts?.length ? task.confirmed_verdicts : task.draft_verdicts
  for (const row of list(results).slice(0, complete ? undefined : 100)) {
    const key = row.target_key
    const target = targets.get(key)
    const expected = target?.expected_results
    const ids = Array.isArray(row.evidence_command_ids) ? row.evidence_command_ids : []
    const hit = row.hit_command_id || row.hit_trace?.command_id
    if (row.verdict === 'not_triggered') add('触发', '未命中', 'issue', ids, row.observed_behavior, '', key)
    else if (hit && ids.includes(hit) && receipts.get(hit) && task.mode === 'fault_injection') {
      add('触发', '命中证据', 'done', [hit], '', '', key)
    }
    const outcomes = { met: '符合预期', not_met: '未达预期', inconclusive: '未决', not_run: '未执行', expected_rejection: '按预期拒绝' }
    const verdicts = { confirmed: '风险确认', excluded: '已排除', blocked: '阻断' }
    const business = Object.hasOwn(outcomes, row.business_outcome)
    const value = business ? outcomes[row.business_outcome] : Object.hasOwn(verdicts, row.verdict) && verdicts[row.verdict]
    const issue = business ? row.business_outcome === 'not_met' : ['confirmed', 'blocked'].includes(row.verdict)
    if (value) add(business ? '业务' : '判定', value, issue ? 'issue' : ['未执行', '未决'].includes(value) ? 'info' : 'done',
      [row.business_command_id, ...ids, ...list(row.steps).flatMap(s => s.evidence_command_ids || [])],
      row.observed_behavior, Array.isArray(expected) ? expected.filter(t => typeof t === 'string').join('，') : expected, key)
  }
  const post = cleanup?.post_check
  const steps = list(cleanup?.steps)
  const bad = cleanup?.status === 'failed' || post?.pid_changed || post?.process_alive === false || steps.some(s => s.ok === false)
  if (bad || cleanup?.status === 'ok') add('清理', bad ? '异常' : '完成', bad ? 'failed' : 'done',
    [...steps.filter(s => s.ok === false).map(s => s.command_id), post?.command_id, ...steps.map(s => s.command_id)],
    post?.process_alive === false ? '未找到目标进程' : post?.pid_changed ? '进程编号已变化' : '')
  if (net) {
    const changed = readings.filter(r => r.status === 'changed')
    const ok = net.status === 'unchanged'
    add('端口复查', ok ? '无变化' : net.status === 'changed' ? '有变化' : '未查全',
      ok ? 'done' : net.status === 'changed' ? 'issue' : 'info',
      (changed.length ? changed : readings).flatMap(r => [...r.after_ids, ...r.before_ids]),
      changed.map(r => r.port + ' ' + (r.field === 'link' ? r.before + ' → ' + r.after : '地址变化')).join('，'))
  }
  const first = entries[0]
  const windowed = !complete && (entries.length > 200 || Number(first?.seq) > 1 ||
    /^cmd-0*([2-9]|[1-9]\d+)$/.test(first?.command_id))
  return { devices, paths, readings, facts, windowed, revision: Number.isSafeInteger(network?.revision) ? network.revision : null }
}
