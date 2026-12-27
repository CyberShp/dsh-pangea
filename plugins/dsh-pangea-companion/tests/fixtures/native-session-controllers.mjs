import assert from 'node:assert/strict'

// Supply the same host-side controller boundary as a registered rc.4 workspace.
// Do not hide envelopes or history conversions in a stub of dshControllers.
export function sessionControllers(cwd, createId, overrides = {}) {
  const workspaceId = 'fixture-workspace'
  return {
    workspaceController: {
      async *follow(signal) {
        signal.throwIfAborted()
        yield { type: 'baseline', value: { items: [{ workspaceId, path: cwd }] } }
      },
    },
    sessionController: {
      async create(request) {
        assert.deepEqual(request, { workspaceId })
        return { sessionId: createId() }
      },
      async rename() {},
      async prompt() { return { accepted: true } },
      async page() { return { records: [], hasMore: false } },
      async cancel() {},
      ...overrides,
    },
  }
}
