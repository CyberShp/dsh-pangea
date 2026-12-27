import path from 'node:path'
import { realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createDshSession, runtimeService } from './workbench-api.js'
import { requireAgentModel } from './agent-models.js'
import { workspaceRoot } from './pangea-api.js'
import { createExecutionAgent } from './live-execution-agent.js'

const MCP_PATH = fileURLToPath(new URL('./live-verification-mcp.mjs', import.meta.url))

async function verificationSession(runtime, { record, cwd, signal, resolveModel, createSession }, role) {
  const rawRoot = workspaceRoot(cwd)
  const root = await realpath(rawRoot).catch(() => rawRoot)
  const model = await resolveModel(runtime, { providerId: record.provider_id, model: record.agent_model, cwd: root })
  signal.throwIfAborted()
  const sessionId = await createSession(runtimeService(runtime, 'apiProxy'), root, `PANGEA ${role} · ${record.id.slice(0, 8)}`)
  const parent = runtimeService(runtime, 'agents')?.get?.(sessionId)
  if (!parent) throw new Error(role + '会话尚未就绪')
  const subagents = runtimeService(runtime, 'subagents')
  signal.throwIfAborted()
  return { model, sessionId, parent, subagents }
}

export function createLiveSkillLearner(runtime, {
  resolveModel = requireAgentModel, createSession = createDshSession,
} = {}) {
  return async ({ record, cwd, scratchDirectory, prompt, signal, onStarted, label = 'Skill 学习' }) => {
    const learner = record.learning_model ? { ...record, agent_model: record.learning_model } : record
    const { parent, model, subagents, sessionId } = await verificationSession(runtime,
      { record: learner, cwd, signal, resolveModel, createSession }, label)
    const worker = await subagents.start(record.provider_id, {
      parent, signal, label: `${label} · ${record.id}`, scratchDirectory,
      pangeaCliWorker: true, agentOptions: { model }, prompt: [{ type: 'text', text: prompt }],
    })
    const completion = Promise.resolve(worker.result)
    completion.catch(() => {})
    try {
      await onStarted({ owner_session_id: sessionId, agent_session_id: String(worker.id), remote_session_id: worker.remoteSessionId ?? null })
      const result = await completion
      signal.throwIfAborted()
      if (result?.stopReason && result.stopReason !== 'completed') throw new Error('学习会话未完成 ' + result.stopReason)
    } finally {
      try { await worker.dispose?.() } catch {}
    }
  }
}

export function createLiveVerificationRunner(runtime, {
  resolveModel = requireAgentModel,
  createSession = createDshSession,
  hardDurationMs = null,
} = {}) {
  return createExecutionAgent({
    hardDurationMs,
    launchSession: async ({ record, cwd, scratchDirectory, prompt, signal, gatewayConfigPath, onSessionEvent }) => {
      const { parent, model, subagents, sessionId } = await verificationSession(runtime,
        { record, cwd, signal, resolveModel, createSession }, '真机核验')
      const worker = await subagents.start(record.provider_id, {
        parent,
        signal,
        label: `真机核验 · ${record.id.slice(0, 8)}`,
        scratchDirectory,
        pangeaCliWorker: true,
        ...(gatewayConfigPath ? { pangeaVerificationMcp: {
          name: 'liveverify',
          command: process.execPath,
          args: [MCP_PATH, '--config', path.resolve(gatewayConfigPath)],
          env: [
            ...(process.versions.electron ? [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }] : []),
            ...(path.isAbsolute(process.env.PANGEA_PYTHON || '') ? [{ name: 'PANGEA_PYTHON', value: process.env.PANGEA_PYTHON }] : []),
          ],
        } } : {}),
        onSessionEvent,
        agentOptions: { model, ...(record.execution_effort ? { verificationEffort: record.execution_effort } : {}) },
        prompt: [{ type: 'text', text: prompt }],
      })
      return { worker, sessionId }
    },
  })
}
