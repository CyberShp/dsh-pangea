import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { codeHubMR, validateCodeHubMR } from '../src/team-codehub-mr.js'

const branch = 'pangea/knowledge/398fb578-8373-4140-9952-42ca178a90f0'
const target = 'release/main'
const sha = '1'.repeat(40)
const config = { url: 'git@alias:qa/team/guides.git', branch: target, directory: 'books/team' }
const token = 'mock-private-token'
const env = { PANGEA_CODEHUB_TOKEN: token }

async function platform(t, arts = false) {
  const calls = []
  const state = {
    row: { iid: 27, source_branch: branch, target_branch: target, title: '连接指南', state: 'opened', sha,
      web_url: 'https://alias/qa/team/guides/mrs/27?session=' + token, author: { name: '作者' } },
    file: { old_path: 'books/team/a.md', new_path: 'books/team/a.md', diff: '@@ -1 +1 @@\n-A\n+B' },
    created: false,
  }
  const root = arts ? '/v4/repositories/1024/merge-requests' : '/api/v4/projects/qa%2Fteam%2Fguides/merge_requests'
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    let body = ''
    for await (const part of req) body += part
    const action = req.method + ' ' + url.pathname.slice(root.length)
    calls.push({ action, query: Object.fromEntries(url.searchParams), body: body && JSON.parse(body) })
    const send = (data, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (!url.pathname.startsWith(root)) return send('Wrong endpoint', 404)
    if (req.headers[arts ? 'x-auth-token' : 'private-token'] !== token) return send('Missing token', 401)
    if (state.redirect) { res.writeHead(307, { location: '/redirect' }); return res.end() }
    if (state.error) return send({ message: token }, 403)
    switch (action) {
      case 'GET ':
        return send(state.created ? [state.row, { ...state.row, iid: 28, target_branch: 'other' },
          { ...state.row, iid: 29, source_branch: 'app/fix' },
          { ...state.row, iid: 30, source_project_id: 2, target_project_id: 1, source_repository_id: 2, target_repository_id: 1 }] : [])
      case 'GET /27': return send(state.row)
      case 'POST ':
        state.created = true
        if (state.lost) return res.destroy()
        return send(state.row, 201)
      case 'GET /27/changes':
      case 'GET /27/diffs':
        if (state.raced) state.row.sha = '2'.repeat(40)
        return send(arts ? { change_count: 1, changes: [state.file], diff_refs: { head_sha: sha } } : [state.file])
      case 'POST /27/notes': return send({ id: 15 })
      case 'PUT /27': state.row.state = 'closed'; return send(state.row)
      case 'POST /27/approve':
      case 'PUT /27/approval': return send({ state: 'approved' })
      case 'PUT /27/merge': state.row.state = 'merged'; return send(state.row)
      default: return send('not found', 404)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  const apiUrl = 'http://127.0.0.1:' + server.address().port + (arts ? '/v4' : '/api/v4')
  const options = { ...config, apiUrl, ...(arts ? { project: '1024' } : {}) }
  const auth = { ...env, PANGEA_CODEHUB_API_URL: apiUrl }
  return { state, options, auth, calls, mr: codeHubMR(options, { env: auth }) }
}

test('no API configured keeps the Git contribution and links to the repository MR form without claiming publication', async () => {
  const client = codeHubMR(config, { env })
  assert.equal(client.webUrl, 'https://alias/qa/team/guides')
  const receipt = await client.create({ branch, title: '任意标题' })
  assert.equal(receipt.state, 'manual')
  assert.equal(receipt.iid, null)
  const url = new URL(receipt.url)
  assert.equal(url.origin + url.pathname, 'https://alias/qa/team/guides/-/merge_requests/new')
  assert.equal(url.searchParams.get('merge_request[source_branch]'), branch)
  assert.equal(url.searchParams.get('merge_request[target_branch]'), target)
  assert.deepEqual(await client.list(), [])
  await assert.rejects(client.get(1), /网页/)
  await assert.rejects(client.create({ branch: target, title: '错误分支' }), /贡献分支/)
})

for (const arts of [false, true]) {
  const mode = arts ? 'CodeArts Repo v4' : 'GitLab v4'
  test(mode + ' creates once, filters the inbox, shows the diff and delegates approval and merge to the platform', async t => {
    const { mr, calls } = await platform(t, arts)
    const proposal = { branch, title: '连接指南', description: '修订' }
    const receipt = await mr.create(proposal)
    assert.equal(receipt.iid, 27)
    assert.equal(receipt.url, 'https://alias/qa/team/guides/mrs/27')
    assert.deepEqual(calls[1].body, { title: proposal.title, description: proposal.description, source_branch: branch, target_branch: target })
    assert.deepEqual(await mr.list(), [receipt])
    assert.match(await mr.diff(27, sha), /--- books\/team\/a.md[\s\S]*-A\n\+B/)
    const approved = await mr.review({ iid: 27, decision: 'approve', sha, reason: '通过' })
    assert.equal(approved.state, 'opened')
    assert.equal(approved.review, 'approve')
    const merged = await mr.review({ iid: 27, decision: 'merge', sha })
    assert.equal(merged.state, 'merged')
    const writes = calls.filter(c => !c.action.startsWith('GET'))
    assert.deepEqual(writes.map(c => c.action), ['POST ', arts ? 'PUT /27/approval' : 'POST /27/approve', 'PUT /27/merge'])
    assert.deepEqual(writes[1].body, arts ? { action_type: 'approve', approver_comment: '通过' } : { sha })
    assert.deepEqual(writes[2].body, arts ? { force_merge: false } : { sha })
    assert.equal((await mr.create(proposal)).state, 'merged')
    assert.equal(calls.filter(c => c.action === 'POST ').length, 1)
    assert.equal(calls.at(-1).query.source_branch, branch)
    assert.equal(calls.at(-1).query.state, 'all')
    assert.doesNotMatch(JSON.stringify([receipt, calls]), new RegExp(token))
  })
  test(mode + ' handles a lost POST response and submits the reason for rejection', async t => {
    const { mr, calls, state } = await platform(t, arts)
    state.lost = true
    const receipt = await mr.create({ branch, title: '连接指南' })
    assert.equal(receipt.iid, 27)
    assert.equal(calls.filter(c => c.action === 'POST ').length, 1)
    await assert.rejects(mr.review({ iid: 27, decision: 'reject', sha }), /退回意见/)
    const result = await mr.review({ iid: 27, decision: 'reject', sha, reason: '补充恢复步骤' })
    const writes = calls.filter(c => !c.action.startsWith('GET')).slice(1)
    assert.deepEqual(writes.map(c => c.body), arts ? [{ action_type: 'reject', approver_comment: '补充恢复步骤' }]
      : [{ body: '补充恢复步骤' }, { state_event: 'close' }])
    assert.equal(result.review, 'reject')
    assert.equal(result.state, arts ? 'opened' : 'closed')
  })
}

test('refuses an old version, a changed head while reading, an unrelated MR or a partial diff without writing', async t => {
  const { mr, state, calls } = await platform(t)
  const review = () => mr.review({ decision: 'merge', iid: 27, sha })
  await assert.rejects(mr.review({ decision: 'approve', iid: 27, sha: 'a'.repeat(40) }), /已变化/)
  state.row.target_branch = 'production'
  await assert.rejects(review(), /不属于/)
  state.row.target_branch = target
  state.file.new_path = 'books/team/../../outside'
  await assert.rejects(review(), /目录外/)
  state.file.new_path = state.file.old_path
  state.file.collapsed = true
  await assert.rejects(review(), /不完整/)
  state.file.collapsed = false
  state.raced = true
  await assert.rejects(review(), /已变化/)
  assert.ok(calls.every(c => c.action.startsWith('GET')))
})

test('MR credentials are environment only, bound to an endpoint and never echoed or redirected', async t => {
  const { mr, state, calls, options, auth } = await platform(t)
  for (const apiUrl of ['https://user:pw@api.test/v4', 'https://api.test/api/v4?token=value', 'http://api.test/api/v4']) {
    assert.throws(() => validateCodeHubMR({ ...config, apiUrl }), /HTTPS/)
  }
  assert.throws(() => validateCodeHubMR({ ...config, tokenEnv: 'PRIVATE_KEY' }), /PANGEA_CODEHUB_TOKEN/)
  assert.throws(() => validateCodeHubMR({ ...config, apiUrl: 'https://example.test/v4' }), /数字仓库/)
  await assert.rejects(codeHubMR(options, { env: {} }).list(), /PANGEA_CODEHUB_TOKEN/)
  await assert.rejects(codeHubMR(options, { env }).list(), /PANGEA_CODEHUB_API_URL/)
  await assert.rejects(codeHubMR({ ...options, apiUrl: options.apiUrl + '/x/api/v4' }, { env: auth }).list(), /PANGEA_CODEHUB_API_URL/)
  await assert.rejects(mr.get('../other'), /编号/)
  assert.equal(calls.length, 0)
  state.error = true
  await assert.rejects(mr.list(), e => e.message.includes('403') && !e.message.includes(token))
  state.error = false
  state.redirect = true
  await assert.rejects(mr.list(), /网络/)
  assert.equal(calls.length, 2)
  state.redirect = false
  state.row.title = token
  state.row.web_url = 'https://unknown.test/' + token
  const row = await mr.get(27)
  assert.doesNotMatch(JSON.stringify(row), /mock-private-token|unknown.test/)
})

test('CodeArts with a bound Git cache compares the exact head and never falls back from a conflicting or empty Git diff', async t => {
  const { options, auth, state, calls } = await platform(t, true)
  let received
  const bound = fn => codeHubMR(options, { env: auth, git: { reviewDiff: fn } })
  const client = bound(async input => { received = input; return '--- books/team/a.md\n+++ books/team/a.md\n-A\n+B' })
  assert.match(await client.diff(27, sha), /-A\n\+B/)
  assert.deepEqual(received, { branch, sha })
  await assert.rejects(bound(async () => { throw Error('目录外') }).review({ iid: 27, sha, decision: 'merge' }), /目录外/)
  await assert.rejects(bound(async () => '').review({ iid: 27, sha, decision: 'approve' }), /不完整/)
  await assert.rejects(bound(async () => {
    state.row.sha = 'b'.repeat(40)
    return '+new'
  }).review({ iid: 27, sha, decision: 'approve' }), /已变化/)
  assert.ok(calls.every(c => c.action === 'GET /27'))
})
