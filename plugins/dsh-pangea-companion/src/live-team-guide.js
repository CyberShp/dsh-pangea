import { existsSync } from 'node:fs'
import { needsSkillLearning } from './live-skill-context.js'

// A host may inject the service. Desktop builds that also ship the knowledge
// provider can instantiate their local adapter without a cross-repository import.
export function teamGuideProvider(injected) {
  if (injected) return () => injected
  const peer = new URL('./team-knowledge.js', import.meta.url)
  if (!process.env.PANGEA_KNOWLEDGE_HOME || !existsSync(peer)) return null
  let provider
  return () => provider ??= import(peer.href).then(mod => mod.knowledgeHubFromEnv())
}

function checkScope(doc, domain, scope) {
  if (!doc || typeof doc.topic !== 'string' || doc.topic.toLowerCase() !== domain.toLowerCase() ||
      !/^[a-f0-9]{64}$/.test(doc.digest) || !Number.isSafeInteger(doc.revision) || doc.revision < 1 ||
      (doc.model && doc.model.toLowerCase() !== scope.array_model.toLowerCase()) ||
      (doc.version && doc.version !== scope.firmware_version) ||
      (doc.deployment && doc.deployment !== scope.deployment)) {
    throw new Error('团队知识与当前目标或版本不匹配')
  }
  if (doc.operation_access || doc.quality?.migration?.access || doc.operation?.format === 'pangea.precise/4') {
    throw new Error('该团队知识仅支持隔离复演或专用宿主，禁止用于普通核验')
  }
}

export async function bindTeamGuide(provider, { dataRoot, targets, environment, articleId: requestedArticleId }) {
  const domain = targets[0]?.domain
  if (!provider || typeof domain !== 'string' || !/^[\p{L}][\p{L}\p{N}_-]{0,63}$/u.test(domain) ||
      !targets.every(t => t.domain === domain) || !await needsSkillLearning(dataRoot, targets)) return
  const hub = await provider()
  if (!hub || hub.local) return
  // Do not forward device addresses, case text, user hints or credentials.
  const scope = {
    ...(requestedArticleId ? { articleId: requestedArticleId } : {}),
    deployment: String(environment.deployment || '').trim(),
    array_model: String(environment.array_model || '').trim(),
    firmware_version: String(environment.firmware_version || environment.product_version || environment.version || '').trim(),
  }
  const selected = await hub.bind(domain, scope)
  if (!selected) return
  checkScope(selected, domain, scope)
  const { digest, topic, articleId, revision } = selected
  const requireSame = doc => {
    checkScope(doc, domain, scope)
    if (doc.digest !== digest || doc.revision !== revision || doc.articleId !== articleId) {
      throw new Error('团队知识版本已变化，已停止核验')
    }
  }
  const current = await hub.content(digest, true)
  requireSame(current)
  if (typeof current.body !== 'string' || !current.body.trim() || current.body.length > 20000) {
    throw new Error('团队知识正文为空或超出完整核对范围')
  }
  return {
    binding: {
      digest, topic, articleId, revision,
      ...(typeof current.title === 'string' && { title: current.title }),
      ...(current.deployment && { deployment: current.deployment }),
    },
    body: current.body,
    check: async () => requireSame(await hub.checkBinding(digest)),
  }
}
