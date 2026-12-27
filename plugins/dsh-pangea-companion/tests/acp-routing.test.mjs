import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createLiveVerificationRunner, createLiveSkillLearner } from '../src/live-verification.js'
import { createInjectionGenerator } from '../src/fault-injection-agent.js'
import { discoverAgentModels } from '../src/agent-models.js'
import { createSourceFirstAcpRun } from '../src/source-first-acp.js'
import { acpService } from '../src/acp-runtime.js'

async function staging(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'acp-routing-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(path.join(cwd, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents/pangea/dsh.md'), '# PANGEA')
  return { cwd, record: { id: 'test', provider_id: 'pangea-nga', agent_model: 'fixture' },
    scratchDirectory: cwd, outputPath: path.join(cwd, 'result.json'),
    prompt: 'first business prompt', signal: new AbortController().signal }
}

const factories = { verification: createLiveVerificationRunner, learning: createLiveSkillLearner, injection: createInjectionGenerator }
test('optional Cordis service lookup works with a late plugin and never dispatches to the native registry', async t => {
  const args = await staging(t)
  const native = { getProvider() { assert.fail('native registry lookup') }, start() { assert.fail('native dispatch') } }
  const registry = new Map([['subagents', native]])
  const context = { subagents: native, get: key => registry.get(key),
    get pangeaAcp() { assert.fail('implicit access requires a Cordis inject declaration') } }
  assert.equal(acpService(context), undefined)
  await assert.rejects(discoverAgentModels(context, { providerId: 'pangea-nga', cwd: args.cwd }), /dsh-pangea-acp/)
  for (const factory of Object.values(factories)) {
    const start = factory(context, { resolveModel: () => assert.fail('should not probe without an ACP plugin'),
      createSession: () => assert.fail('should not create an orphan session') })
    await assert.rejects(start(args), /dsh-pangea-acp/)
  }
  assert.throws(() => createSourceFirstAcpRun({ subagents: native }), /dsh-pangea-acp/)
  const service = { getProvider: () => ({ discoverModels: async () => ({ models: [{ id: 'only-acp' }] }) }) }
  registry.set('pangeaAcp', service)
  assert.equal((await discoverAgentModels(context, { providerId: 'pangea-nga', cwd: args.cwd })).models[0].id, 'only-acp')
  registry.delete('pangeaAcp')
  assert.equal(acpService(context), undefined)
})

for (const [label, factory] of Object.entries(factories)) {
  test(label + ' persists binding once before the first real prompt, including when persistence fails', async t => {
    const args = await staging(t)
    const binding = { id: 'local-1', remoteSessionId: 'remote-1', processId: 42 }
    const trace = []
    const runtime = {
      agents: { get: () => ({ id: 'owner' }) },
      get subagents() { assert.fail('native registry must be untouched') },
      pangeaAcp: { async start(providerId, request) {
        assert.equal(providerId, args.record.provider_id)
        assert.equal(request.agentOptions.model, 'fixture')
        assert.deepEqual(request.prompt, [{ type: 'text', text: args.prompt }])
        assert.equal('pangeaCliWorker' in request, false)
        await request.beforeFirstPrompt(binding)
        trace.push('sent')
        await writeFile(args.outputPath, JSON.stringify({ summary: 'fixture', edits: [] }))
        return { ...binding, result: Promise.resolve({ stopReason: 'completed' }), dispose: async () => {} }
      } },
    }
    const start = factory(runtime, { resolveModel: async () => 'fixture', createSession: async () => 'owner' })
    await assert.rejects(start({ ...args, onStarted: async () => { throw new Error('persistence refused') } }), /persistence refused/)
    assert.deepEqual(trace, [])
    await start({ ...args, validateOutput: value => ({ ok: true, value }), onStarted: async info => {
      assert.deepEqual(info, { owner_session_id: 'owner', agent_session_id: 'local-1', remote_session_id: 'remote-1' })
      await new Promise(resolve => setImmediate(resolve))
      trace.push('saved')
    } })
    assert.deepEqual(trace, ['saved', 'sent'])
  })
}
