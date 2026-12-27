import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeSpaceRows, nativeSpaceCommands } from '../src/native-spaces.js'

function host() {
  const calls = []
  const snapshot = {
    items: [
      { workspaceId: 'alpha', path: '/alpha', title: 'Alpha', sessionIds: ['current', 'older', 'archive', 'child', 'side', 'hidden', 'named'] },
      { workspaceId: 'beta', path: '/beta', title: 'Beta', sessionIds: ['chat', 'pinned'] },
      { workspaceId: 'empty', path: '/empty', title: 'Empty', sessionIds: [] },
    ],
    archivedSessionIds: ['archive'], pinnedSessionIds: ['pinned'],
  }
  const rows = [
    { id: 'current', updatedAt: 120, blank: true },
    { id: 'hidden', updatedAt: 125, blank: true },
    { id: 'named', updatedAt: 124, blank: true, title: '保存草稿' },
    { id: 'archive', updatedAt: 130, blank: true },
    { id: 'child', updatedAt: 130, origin: 'subagent' },
    { id: 'side', updatedAt: 130, origin: 'side' },
    { id: 'older', updatedAt: 100, title: 'Old title' },
    { id: 'pinned', updatedAt: 15, title: 'Pinned' },
    { id: 'chat', updatedAt: 126, title: 'Newest', running: true },
    { id: 'ungrouped', updatedAt: 22, cwd: '/loose', title: 'Loose files' },
  ]
  const sessions = { ids: rows.map(row => row.id), byId: Object.fromEntries(rows.map(row => [row.id, row])) }
  const selected = { key: 'current' }
  const ctx = {
    workspaces: {
      list: { getSnapshot: () => snapshot },
      create: async ({ path }) => { calls.push(['create', path]); return snapshot.items.find(space => space.path === path) },
    },
    sessions: { list: { getSnapshot: () => sessions } },
    uiSession: { adapter: { current: { getSnapshot: () => selected } } },
    uiWorkspace: {
      unarchiveSession: id => calls.push(['restore', id]),
      openSession: id => calls.push(['open', id]),
      openWorkspace: id => calls.push(['connect', id]),
      pickDirectory: async () => '/beta',
    },
  }
  return { ctx, selected, sessions, snapshot, calls }
}

test('scope comes from native membership, not arbitrary retained rows; hidden worker identities do not leak', () => {
  const { snapshot, sessions } = host()
  sessions.byId.unlisted = { id: 'unlisted', title: 'retained' }
  const before = JSON.stringify({ snapshot, sessions })
  const rows = nativeSpaceRows(snapshot, sessions, 'current')
  assert.deepEqual(rows.map(row => row.id), ['pinned', 'archive', 'chat', 'named', 'current', 'older', 'ungrouped'])
  assert.equal(rows[0].space.workspaceId, 'beta')
  assert.equal(rows[0].pinned, true)
  assert.equal(rows[1].archived, true)
  assert.equal(rows[2].running, true)
  assert.equal(rows[3].title, '保存草稿')
  assert.equal(rows[4].current, true)
  assert.equal(rows.at(-1).space, undefined)
  assert.equal(JSON.stringify({ snapshot, sessions }), before)
})

test('workspace switch prefers its active member, then newest, leaves blank reuse to native navigation', async () => {
  const { ctx, calls, snapshot, selected } = host()
  const commands = nativeSpaceCommands(ctx)
  await commands.open(snapshot.items[0])
  await commands.open(snapshot.items[1])
  await commands.open(snapshot.items[2])
  selected.key = undefined
  await commands.open(snapshot.items[0])
  assert.deepEqual(calls, [['open', 'current'], ['open', 'chat'], ['connect', 'empty'], ['open', 'named']])
})

test('a workspace with only archived sessions never reopens them automatically', async () => {
  const { ctx, snapshot, calls } = host()
  snapshot.archivedSessionIds.push('chat', 'pinned')
  await nativeSpaceCommands(ctx).open(snapshot.items[1])
  assert.deepEqual(calls, [['connect', 'beta']])
})

test('cancelling a native picker is inert and the desktop bridge wins over a global picker', async t => {
  const { ctx, snapshot, calls } = host()
  const saved = Object.getOwnPropertyDescriptor(globalThis, '__DSH_DIRECTORY_PICKER__')
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, '__DSH_DIRECTORY_PICKER__', saved)
    else delete globalThis.__DSH_DIRECTORY_PICKER__
  })
  const commands = nativeSpaceCommands(ctx)
  globalThis.__DSH_DIRECTORY_PICKER__ = { pick: async () => null }
  assert.equal(await commands.add(), null)
  assert.equal(calls.length, 0)
  globalThis.__DSH_DIRECTORY_PICKER__.pick = async () => '/alpha'
  assert.equal(await commands.add(), snapshot.items[0])
  delete globalThis.__DSH_DIRECTORY_PICKER__
  assert.equal(await commands.add(), snapshot.items[1])
  assert.deepEqual(calls, [['create', '/alpha'], ['create', '/beta']])
})

test('session rename runs through the retained native session and propagates refusal without a local overwrite', async () => {
  const { ctx, sessions, calls } = host()
  ctx.sessions.using = async (id, options, run) => {
    calls.push([id, options.source])
    return run({ binding: { session: { rename: async title => {
      calls.push(title)
      return { ok: false, error: { message: '只读会话' } }
    } } } })
  }
  await assert.rejects(nativeSpaceCommands(ctx).rename('older', '测试主题'), /只读会话/)
  assert.deepEqual(calls, [['older', 'workspaceOperation'], '测试主题'])
  assert.equal(sessions.byId.older.title, 'Old title')
})

test('restore makes a hidden blank reachable while respecting the active chat for named sessions', async () => {
  const { ctx, calls, selected } = host()
  const commands = nativeSpaceCommands(ctx)
  await commands.restore('archive')
  await commands.restore('named')
  selected.key = undefined
  await commands.restore('older')
  assert.deepEqual(calls, [['restore', 'archive'], ['open', 'archive'], ['restore', 'named'], ['restore', 'older'], ['open', 'older']])
})
