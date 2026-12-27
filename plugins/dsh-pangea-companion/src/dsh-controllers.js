import { randomUUID } from 'node:crypto'

// Keep PANGEA's local request/result contract at the business boundary. These
// calls stay in the Host and use only rc.4 services, with no Gateway loopback.
function operation(call) {
  return async ({ payload, rpcId, signal = new AbortController().signal }) => {
    signal.throwIfAborted()
    const value = await call(payload, signal, rpcId)
    return { result: { ok: true, value } }
  }
}

async function workspaceSnapshot(controller, signal) {
  // rc.4 exposes a baseline followed by live changes. Leaving the loop here
  // closes the subscription even if the baseline is empty.
  for await (const frame of controller.follow(signal)) {
    if (frame.type === 'baseline') return frame.value
  }
  throw new Error('DSH 工作区目录未就绪')
}

async function modelCatalog(llm) {
  const groups = [], failures = []
  const providers = llm.listProviders()
  const results = await Promise.allSettled(providers.map(({ id }) => llm.listModels(id)))
  results.forEach((result, index) => {
    const { id, name } = providers[index]
    if (result.status === 'fulfilled') groups.push({ id, name, models: result.value })
    else failures.push({ provider: id, message: result.reason?.message ?? String(result.reason) })
  })
  return { groups, failures }
}

export function dshControllers(ctx) {
  const session = ctx?.sessionController
  if (!session) return undefined
  return {
    workspace: { list: operation((_, signal) => workspaceSnapshot(ctx.workspaceController, signal)) },
    sessions: {
      create: operation(request => session.create(request)),
      rename: operation(request => session.rename(request)),
      selectModel: operation(request => session.selectModel(request)),
      cancel: operation(request => session.cancel(request)),
      prompt: operation((request, signal, rpcId) =>
        session.prompt({ ...request, requestId: request.requestId ?? rpcId ?? randomUUID() }, signal)),
      history: operation(async ({ sessionId, ...page }, signal) => {
        const result = await session.page({ ...page, address: { kind: 'session', sessionId } }, signal)
        return { events: result.records, hasMore: result.hasMore }
      }),
    },
    llm: {
      providers: operation(() => {
        const directory = new Map(ctx.llm.listConfigurableProviders().map(item => [item.provider, item]))
        const providers = ctx.llm.listProviders().map(({ id, name }) => ({
          provider: id, displayName: name, ...directory.get(id), active: true,
        }))
        return { providers }
      }),
      models: operation(() => modelCatalog(ctx.llm)),
    },
    settings: { describe: operation(() => ctx.settingsController.describe()) },
    credentials: {
      describe: operation(async ({ refs }) => {
        const entries = await Promise.all(refs.map(async ref => {
          const { configured } = await ctx.credentials.describe(ref)
          return [ref, { configured }]
        }))
        return { credentials: Object.fromEntries(entries) }
      }),
    },
  }
}
