// CodeArts Repo v4 and GitLab-compatible CodeHub installations use different
// resources and authentication. SSH is only used by the separate Git adapter.
const contribution = /^pangea\/knowledge\/[A-Za-z0-9_-]+$/
const commit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const stale = 'MR 的提交已变化，请刷新差异后重新审核'
const incomplete = 'MR 的差异不完整，请在 CodeHub 核对'
const manual = '未启用 MR API，请在 CodeHub 网页处理'
const maxBytes = 8 * 1024 * 1024
const base = value => value.replace(/\/+$/, '')
function check(ok, message) {
  if (!ok) throw new Error(message)
}
function endpoint(value) {
  const url = URL.parse(value)
  check(url && !url.username && !url.password && !/[?#\\\s]/.test(value) &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))),
  'CodeHub 地址需使用 HTTPS，不能含凭据、参数或片段')
  return url
}
function settings(config) {
  const scp = /^(?:[^@/:]+@)?(\[[^\]]+\]|[\w.-]+):(?!\/\/)(.+)$/.exec(config.url)
  const git = URL.parse(scp ? `ssh://${scp[1]}/${scp[2]}` : config.url)
  const path = git?.pathname.replace(/^\/+|\.git$/g, '') || ''
  const host = git?.hostname?.toLowerCase()
  const web = config.webUrl ? base(endpoint(config.webUrl).href)
    : host ? base(`https://${git.protocol === 'https:' ? git.host : host}/${path}`) : ''
  check(!config.tokenEnv || config.tokenEnv === 'PANGEA_CODEHUB_TOKEN', '仅支持 PANGEA_CODEHUB_TOKEN')
  if (!config.apiUrl) return { web }
  const api = endpoint(config.apiUrl)
  const root = base(api.href)
  check(root.endsWith('/v4'), 'GitLab 兼容接口请填写 /api/v4，CodeArts Repo 请填写 /v4')
  const arts = !root.endsWith('/api/v4')
  const project = String(config.project || (arts ? '' : path))
  check(/^[1-9]\d*$/.test(project) || (!arts && /^[^\s?#\\%]+\/[^\s?#\\%]+$/.test(project) &&
    project.split('/').every(part => part && part !== '.' && part !== '..')),
  arts ? 'CodeArts Repo 需要数字仓库 ID' : '请填写项目路径或数字 ID')
  const resource = arts ? `repositories/${project}/merge-requests` : `projects/${encodeURIComponent(project)}/merge_requests`
  return { web, host, arts, root, resource: `${root}/${resource}`, api }
}

export function validateCodeHubMR(config) {
  settings(config)
}

function number(iid) {
  check(/^[1-9]\d*$/.test(String(iid)) && Number.isSafeInteger(+iid), '无效的 MR 编号')
  return +iid
}

export function codeHubMR(config, { signal, env = process.env, git } = {}) {
  const { web, host, arts, root, resource, api } = settings(config)
  const target = config.branch
  const directory = (config.directory || 'knowledge') + '/'
  const redact = value => String(value ?? '').replaceAll(env.PANGEA_CODEHUB_TOKEN, '[已隐藏]')
  async function request(suffix, method = 'GET', body) {
    check(resource, manual)
    const token = env.PANGEA_CODEHUB_TOKEN
    check(token && !/[\r\n]/.test(token), '请为 PANGEA 设置 PANGEA_CODEHUB_TOKEN 后重试 MR 操作')
    // The desktop can explicitly bind the token to a different API host
    // (including SSH aliases). Never forward credentials across redirects.
    check(env.PANGEA_CODEHUB_API_URL ? base(endpoint(env.PANGEA_CODEHUB_API_URL).href) === root
      : api.hostname === host, 'MR 接口与 Git 主机不同，请使用 PANGEA_CODEHUB_API_URL 指定可信接口根地址')
    const timeout = AbortSignal.timeout(20000)
    let status
    try {
      const response = await fetch(resource + suffix, {
        method, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { [arts ? 'X-Auth-Token' : 'PRIVATE-TOKEN']: token, Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
      })
      if (!response.ok) {
        status = response.status
        await response.body?.cancel()
        throw new Error()
      }
      const chunks = []
      let size = 0
      for await (const chunk of response.body || []) {
        size += chunk.byteLength
        if (size > maxBytes) throw new Error()
        chunks.push(chunk)
      }
      const data = size ? JSON.parse(Buffer.concat(chunks).toString()) : null
      if (data?.error_code || data?.error) throw new Error()
      return data
    } catch {
      // Raw API errors, URLs and echoed headers never enter user-visible logs.
      if (signal?.aborted) throw new Error('MR 操作已取消')
      const message = status ? `HTTP ${status}` : timeout.aborted ? '超时' : '网络或响应异常'
      throw Object.assign(new Error(`CodeHub MR 请求失败（${message}），请核对接口、权限并刷新状态`), { status })
    }
  }
  function belongs(row) {
    const sourceId = arts ? row?.source_repository_id : row?.source_project_id
    const targetId = arts ? row?.target_repository_id ?? row?.repository_id : row?.target_project_id
    return row?.target_branch === target && typeof row.source_branch === 'string' && contribution.test(row.source_branch) &&
      (!sourceId || !targetId || sourceId === targetId)
  }
  function item(row) {
    check(belongs(row), '该 MR 不属于当前知识库贡献分支')
    const iid = number(row.iid)
    const link = URL.parse(row.web_url)
    const url = link && !link.username && !link.password &&
      [URL.parse(web)?.origin, api.origin].includes(link.origin)
      ? link.origin + link.pathname : web && !arts ? `${web}/-/merge_requests/${iid}` : web
    const sha = row.sha || row.diff_refs?.head_sha
    return { iid, title: redact(row.title), state: redact(row.state), url: redact(url), branch: redact(row.source_branch),
      target, sha: typeof sha === 'string' && commit.test(sha) ? redact(sha) : '',
      author: redact(row.author?.name || row.author?.username) }
  }
  const paging = page => arts ? { limit: 100, offset: page * 100 } : { per_page: 100, page: page + 1 }
  async function list(branch) {
    if (!resource) return []
    const entries = []
    for (let page = 0; page < 50; page++) {
      const query = new URLSearchParams({ ...paging(page), state: branch ? 'all' : 'opened',
        target_branch: target, ...(branch ? { source_branch: branch } : {}) })
      const data = await request('?' + query)
      check(Array.isArray(data), 'CodeHub 未返回 MR 列表')
      entries.push(...data.filter(row => belongs(row) && (branch ? row.source_branch === branch : row.state === 'opened')).map(item))
      if (data.length < 100) return entries
    }
    throw new Error('待审核的 MR 过多，请在 CodeHub 查看')
  }
  async function get(iid) {
    const row = item(await request('/' + number(iid)))
    check(row.iid === +iid, 'MR 编号不匹配')
    return row
  }
  async function create({ branch, title, description = '' }) {
    check(contribution.test(branch) && branch !== target, '无效的知识贡献分支')
    if (!resource) {
      const query = new URLSearchParams({ 'merge_request[source_branch]': branch, 'merge_request[target_branch]': target })
      return { iid: null, title, state: 'manual', url: web && `${web}/-/merge_requests/new?${query}`, branch, target, sha: '' }
    }
    // Stable contribution branches are the retry key, even if the first POST
    // succeeded just before a timeout or the MR was closed in the meantime.
    const existing = (await list(branch))[0]
    if (existing) return existing
    try {
      const row = item(await request('', 'POST', { source_branch: branch, target_branch: target, title, description }))
      check(row.branch === branch, 'MR 分支不匹配')
      return row
    } catch (error) {
      if (!signal?.aborted) {
        const receipt = await list(branch).catch(() => [])
        if (receipt.length) return receipt[0]
      }
      throw error
    }
  }
  async function apiDiff(before) {
    const lines = []
    let size = 0
    for (let page = 0; ; page++) {
      check(page < 50, incomplete)
      const query = new URLSearchParams(paging(page))
      const data = await request(`/${before.iid}/${arts ? 'changes' : 'diffs'}?${query}`)
      const files = arts ? [data].flat().flatMap(row => row?.changes || []) : data
      check(Array.isArray(files) && !data?.overflow, incomplete)
      if (data?.diff_refs?.head_sha) check(data.diff_refs.head_sha === before.sha, stale)
      for (const file of files) {
        const paths = [file?.old_path, file?.new_path]
        check(paths.every(p => typeof p === 'string' && p.startsWith(directory) && !/[\r\n\\]/.test(p) &&
          !p.split('/').includes('..')), 'MR 包含知识目录外的文件，请在 CodeHub 核对')
        check(!file.binary && !file.too_large && !file.collapsed && typeof file.diff === 'string' && file.diff, incomplete)
        const patch = `--- ${paths[0]}\n+++ ${paths[1]}\n${file.diff}`
        size += Buffer.byteLength(patch)
        check(size <= maxBytes, incomplete)
        lines.push(patch)
      }
      if (files.length < 100) {
        check(lines.length && !(data?.change_count > lines.length), incomplete)
        break
      }
    }
    return lines.join('\n')
  }
  async function diff(iid, expectedSha) {
    const before = await get(iid)
    check(commit.test(before.sha) && (!expectedSha || before.sha === expectedSha), stale)
    // Some CodeArts v4 installations require file_path for /changes. The
    // bound repository can compare the full tree without guessing file names.
    // Never hide a Git validation failure by falling back to a partial API diff.
    const patch = arts && git
      ? await git.reviewDiff({ branch: before.branch, sha: before.sha })
      : await apiDiff(before)
    check(typeof patch === 'string' && patch.trim() && Buffer.byteLength(patch) <= maxBytes, incomplete)
    const after = await get(iid)
    check(after.sha === before.sha && after.branch === before.branch && after.state === before.state, stale)
    return redact(patch)
  }
  async function review({ iid, sha, decision, reason = '' }) {
    const id = '/' + number(iid)
    check(['approve', 'reject', 'merge'].includes(decision), '无效的 MR 审核操作')
    check(typeof reason === 'string' && reason.length <= 2000 && (decision !== 'reject' || reason.trim()), '请填写退回意见（最多 2000 字）')
    const row = await get(iid)
    check(row.state === 'opened' && commit.test(sha) && sha === row.sha, stale)
    if (decision !== 'reject') await diff(iid, sha)
    if (decision === 'merge') {
      await request(id + '/merge', 'PUT', arts ? { force_merge: false } : { sha })
    } else if (arts) {
      await request(id + '/approval', 'PUT', { action_type: decision, approver_comment: reason })
    } else if (decision === 'approve') {
      await request(id + '/approve', 'POST', { sha })
    } else {
      await request(id + '/notes', 'POST', { body: reason })
      check((await get(iid)).sha === sha, stale)
      await request(id, 'PUT', { state_event: 'close' })
    }
    const current = await get(iid)
    check(current.sha === sha, '审核期间 MR 已更新，请到 CodeHub 核实审核结果')
    return { ...current, review: decision }
  }
  return { webUrl: web, create, list: () => list(), get, diff, review }
}
