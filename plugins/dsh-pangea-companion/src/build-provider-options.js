// Only capabilities returned by the host are selectable. Diagnostics stay
// separate so a malformed or disabled Skill cannot authorize a dispatch.
export const buildProvider = row => (row?.kind === 'skill' || row?.kind === 'mcp') && !row.fetch_only
export const fetchSkill = row => row?.kind === 'skill' && row.fetch === true &&
  typeof row.id === 'string' && /^[0-9a-f]{64}$/.test(row.id)

export function providerOptions(rows) {
  const build_issues = [], fetch_issues = []
  for (const row of rows) {
    if (row?.kind === 'issue') {
      const issue = { name: row.name, reason: row.reason }
      if (row.scope !== 'fetch') build_issues.push(issue)
      if (row.scope !== 'build') fetch_issues.push(issue)
    } else if (row?.kind === 'skill') {
      if (row.fetch_only) build_issues.push({ name: row.name, reason: '仅支持取包，请在「构建包获取」选择。' })
      if (!row.fetch) fetch_issues.push({ name: row.name, reason: '此构建 Skill 未提供 scripts/fetch.py，请选择其他取包 Skill。' })
    }
  }
  return { providers: rows.filter(buildProvider), fetch_providers: rows.filter(fetchSkill), build_issues, fetch_issues }
}

// The Agent chosen for execution is independent of the discussion assistant's
// right to initiate a build. Never select a replacement by name or by order.
export const hasAgent = (provider, id) => provider.kind === 'skill' && provider.execution === 'agent' &&
  typeof id === 'string' && id.length > 0 && provider.agents?.some(agent => agent.id === id)

export function executionOf(binding) {
  return binding.execution === 'agent' ? { execution: 'agent', agent_provider: binding.agent_provider } : {}
}

export const agentErrors = {
  BUILD_AGENT_UNAVAILABLE: '所选 Agent 不可用，请检查外部 Agent 配置或在「流程绑定」重新选择。',
  BUILD_AGENT_RECEIPT: 'Agent 未返回有效回执，请检查 Skill 是否支持本次操作。',
  BUILD_AGENT_FAILED: 'Agent 执行失败，请检查所选 Skill 和 Agent 配置。',
}
