import { isDeepStrictEqual } from 'node:util'
import { configuredProviders } from './config.js'
import { createAcpProcessBackend } from './process/index.js'
import { startProvider, validateProvider } from './provider.js'

const requireId = (input, label) => {
  if (typeof input !== 'string' || !input.trim()) throw new Error('ACP requires ' + label)
}

// Host-only. The orchestrator owns Run state and authorization. No native
// SubagentRun is created: a readiness prompt is not a terminal business result.
export function createAcpService({
  providers = configuredProviders(), backend = createAcpProcessBackend(),
  analysisMcpServers, admission, warn, desktop
} = {}) {
  let catalog = new Map(), refreshing
  let environments = desktop?.environments
  const pending = new Map()
  const workers = new Set()
  const bound = new Set()
  const host = { backend, analysisMcpServers, warn }
  let closed = false, stopping, shutdown

  function admit() {
    if (closed || stopping) throw new Error('ACP service is draining')
    admission?.assertOpen()
  }

  // OpenCode processes in this service share a SQLite profile. Launching two
  // at once can exit before initialize with "database is locked". Keep only
  // startup in the queue. The returned worker's turns remain independent.
  let openCodeTail = Promise.resolve()
  async function openProvider(config, request) {
    const { signal } = request
    const begin = () => {
      signal.throwIfAborted()
      admit()
      return startProvider(config, request, host)
    }
    if (config.providerName !== 'pangea-opencode') return begin()
    const previous = openCodeTail
    const slot = Promise.withResolvers()
    openCodeTail = previous.then(() => slot.promise)
    let cancel
    try {
      signal.throwIfAborted()
      await Promise.race([previous, new Promise((_, reject) => {
        cancel = () => reject(signal.reason)
        signal.addEventListener('abort', cancel, { once: true })
      })])
      return await begin()
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel)
      // A queued cancellation must not let a later caller pass the holder.
      slot.resolve()
    }
  }

  function track(worker, key) {
    workers.add(worker)
    const release = () => {
      // After a successful stop, a resumed worker can already own this key
      // when the old handle's dispose or repeated stop completes.
      if (workers.delete(worker) && key) bound.delete(key)
    }
    const dispose = worker.dispose.bind(worker)
    const quiesce = worker.quiesceForRecovery.bind(worker)
    const send = worker.continuePrompt.bind(worker)
    let unconfirmed = false
    worker.continuePrompt = async prompt => {
      admit()
      if (!workers.has(worker)) throw Error('ACP worker stopped for recovery or disposed')
      return send(prompt)
    }
    worker.prompt = worker.continuePrompt
    worker.ready = worker.result
    worker.quiesceForRecovery = async options => {
      const proof = await quiesce(options)
      if (proof.confirmed && proof.processTreeStopped) release()
      else if (options?.explicitStop || worker.readDiagnostics().stopProofFailure) unconfirmed = true
      return proof
    }
    worker.dispose = async () => {
      await dispose()
      if (!unconfirmed) release()
    }
    return worker
  }

  async function start(id, request = {}, expected) {
    admit()
    const entry = catalog.get(id)
    if (!entry) throw new Error('ACP provider unavailable: ' + id)
    if (expected && entry.config !== expected) throw new Error('ACP provider changed: ' + id)
    for (const field of ['outputSchema', 'maxDepth', 'toolFilter', 'persona']) {
      if (request[field] != null) throw Error('External ACP does not support ' + field)
    }
    if (request.resume) {
      requireId(request.resume.taskId, 'original taskId')
      requireId(request.resume.remoteSessionId, 'original remoteSessionId')
      if (request.discoverOnly) throw Error('Discovery cannot restore an ACP task')
    }
    if (!request.discoverOnly && !request.deferPrompt && !request.resume && !Array.isArray(request.prompt)) {
      throw Error('Call open() to create an ACP session without sending a prompt')
    }
    let key = request.resume && JSON.stringify([id, request.resume.remoteSessionId])
    if (key && bound.has(key)) throw new Error('This ACP session already has an active owner')
    if (key) bound.add(key)
    const controller = new AbortController()
    const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal
    const task = Promise.resolve().then(async () => {
      // Reserve the real session before any prompt, even for brand new sessions.
      const claim = remoteId => {
        requireId(remoteId, 'remoteSessionId')
        signal.throwIfAborted()
        admit()
        const actual = JSON.stringify([id, remoteId])
        if (key && key !== actual) throw Error('ACP binding changed during startup')
        if (!key && bound.has(actual)) throw Error('This ACP session already has an active owner')
        key = actual
        bound.add(key)
      }
      const result = await openProvider(entry.config, { ...request, signal, claim, admit })
      if (request.discoverOnly) return result
      if (signal.aborted || closed || stopping) {
        await result.dispose()
        signal.throwIfAborted()
        throw new Error('ACP session already owned or closing')
      }
      return track(result, key)
    })
    pending.set(controller, task)
    try { return await task }
    catch (error) { if (key) bound.delete(key); throw error }
    finally { pending.delete(controller) }
  }

  function discoverModels(id, { cwd, signal, onDiagnostic } = {}, expected) {
    return start(id, { cwd, signal, onDiagnostic, prompt: [], discoverOnly: true }, expected)
  }

  function buildCatalog(specs, profiles) {
    const next = new Map()
    for (const spec of specs) {
      const env = profiles?.get(spec.providerName)
      const config = validateProvider(env ? { ...spec, env: { ...spec.env, ...env } } : spec)
      const id = config.providerName
      if (next.has(id)) throw Error('Duplicate ACP provider: ' + id)
      // Model receipts are tied to provider identity. Preserve receipts for
      // unchanged commands only. In-flight workers retain their launch config.
      const previous = catalog.get(id)
      if (previous && isDeepStrictEqual(previous.config, config)) {
        next.set(id, previous)
        continue
      }
      const provider = Object.freeze({
        name: id, start: request => start(id, request, config),
        discoverModels: options => discoverModels(id, options, config)
      })
      next.set(id, { config, provider })
    }
    return next
  }
  catalog = buildCatalog(providers, environments)

  async function refreshProviders() {
    admit()
    if (!desktop?.discover) return [...catalog.keys()]
    refreshing ??= Promise.resolve().then(async () => {
      const discovered = await desktop.discover()
      const raw = JSON.stringify({ version: discovered.version, providers: discovered.providers })
      const profiles = discovered.environments ?? environments
      const specs = configuredProviders({ ...process.env, PANGEA_ACP_RUNTIME_CONFIG: raw })
      const next = buildCatalog(specs, profiles)
      // Swap the public availability snapshot and registry together, only
      // after all launch specs have passed validation and admission is open.
      admit()
      process.env.PANGEA_ACP_RUNTIME_CONFIG = raw
      environments = profiles
      catalog = next
      return [...catalog.keys()]
    }).finally(() => { refreshing = undefined })
    return refreshing
  }

  function stopWorkers() {
    if (stopping) return stopping
    stopping = Promise.resolve().then(async () => {
      for (const controller of pending.keys()) controller.abort(new Error('ACP host stopping'))
      await Promise.allSettled([...pending.values(), refreshing])
      const results = await Promise.allSettled([...workers].map(async worker => {
        const proof = await worker.stopExecution()
        if (!proof.confirmed || !proof.processTreeStopped) throw Error('ACP process tree stop is unconfirmed')
      }))
      const errors = results.filter(r => r.status === 'rejected').map(r => r.reason)
      if (errors.length) throw new AggregateError(errors, 'ACP teardown incomplete')
    }).finally(() => { stopping = undefined })
    return stopping
  }

  const busy = () => Boolean(refreshing) || pending.size > 0 || workers.size > 0
  const unregister = admission?.registerParticipant('pangea-acp', busy, stopWorkers)
  function dispose() {
    closed = true
    shutdown ??= (async () => {
      try { await stopWorkers() }
      finally { await backend.dispose() }
      unregister?.()
    })()
    return shutdown
  }
  return {
    listProviders: () => [...catalog.keys()],
    refreshProviders,
    getProvider: id => catalog.get(id)?.provider,
    discoverModels, start,
    open: (id, request) => start(id, { ...request, deferPrompt: true }),
    resume(id, request) {
      if (!request?.resume) return Promise.reject(Error('Missing original ACP binding'))
      return start(id, { ...request, deferPrompt: true })
    },
    status: () => ({ closed, draining: Boolean(stopping), starting: pending.size, active: workers.size }),
    drain: stopWorkers, dispose
  }
}
