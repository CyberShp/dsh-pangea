import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { validGuideTopic } from './knowledge-import.js'
import { needsSkillLearning, sharedGuide } from './live-skill-context.js'

// A host may inject the service. Desktop builds that also ship the knowledge
// provider can instantiate their local adapter without a cross-repository import.
export function teamGuideProvider(injected) {
  if (injected) return () => injected
  const peer = new URL('./team-knowledge.js', import.meta.url)
  if (!process.env.PANGEA_KNOWLEDGE_HOME || !existsSync(peer)) return null
  let provider
  return () => provider ??= import(peer.href).then(mod => mod.knowledgeHubFromEnv())
}

export const MAX_TEAM_GUIDES = 12
const MAX_GUIDE_TEXT = 60000
const specificity = r => Number(Boolean(r.deployment)) + Number(Boolean(r.model)) + Number(Boolean(r.version))
const fits = (r, scope) => (!r.deployment || r.deployment === scope.deployment) &&
  (!r.model || r.model.toLowerCase() === scope.array_model.toLowerCase()) &&
  (!r.version || r.version === scope.firmware_version)
const sameTopic = (doc, domain) => doc.topic.toLowerCase() === domain.toLowerCase()
const restricted = doc => doc.operation_access || doc.quality?.migration?.access || doc.operation?.format === 'pangea.precise/4'

function checkScope(doc, domain, scope) {
  if (!doc || typeof doc.topic !== 'string' || (!sameTopic(doc, domain) && !sharedGuide(doc)) ||
      !/^[a-f0-9]{64}$/.test(doc.digest) || !Number.isSafeInteger(doc.revision) || doc.revision < 1 || !fits(doc, scope)) {
    throw new Error('团队知识与当前目标或版本不匹配')
  }
  if (restricted(doc)) {
    throw new Error('该团队知识仅支持隔离复演或专用宿主，禁止用于普通核验')
  }
}

const normalize = text => String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
// An expected result, exception, or prohibition is not a requested operation.
function targetText(target) {
  const parts = []
  const add = value => {
    if (Array.isArray(value)) return value.forEach(add)
    if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        if (!/^(expected|expected_results?|constraints?|预期)/i.test(key)) add(item)
      }
    } else if (typeof value === 'string') {
      for (const clause of value.split(/[，,。；;！？\n]/u)) {
        const negative = /禁止|严禁|不得|不能|不可|不要|无需|不应|不允许|不需要|避免|切勿|参数组合预期|\b(?:no|never|not|without)\b/i.test(clause)
        if (clause.trim() && !negative) parts.push(normalize(clause))
      }
    }
  }
  add([target.title, target.verification_goal, target.entry, target.preconditions, target.steps, target.variants, target.observability, target.cleanup])
  return parts
}

// A title must describe an actual task step. Do not treat a bare domain name,
// a generic verb, or text found only in a guide body as an instruction.
function operationTitle(row, domain) {
  if (!row.title) return ''
  let title = normalize(row.title)
  const prefix = normalize(row.topic)
  if (sameTopic(row, domain) && title.startsWith(prefix) && title.length > prefix.length) {
    const action = title.slice(prefix.length)
    // Retain the object for short or generic suffixes such as “端口基线”.
    if (action.length > 2) title = action
  }
  return title
}

function matchTitle(row, domain, parts) {
  const title = operationTitle(row, domain)
  if (title.length < 2 || title === normalize(domain) || /^(查询|检查|核对|配置|清理|恢复|执行|验证|指南|操作)$/.test(title)) return -1
  const position = parts.findIndex(p => p.includes(title))
  if (position >= 0 || !sameTopic(row, domain)) return position
  // Allow parameters between a verb and its object, e.g. 创建 4 口 Bond.
  const pair = title.match(/^(查询|检查|核对|创建|配置|下发|删除|清理|恢复|断开|启动|停止|建立|挂载|卸载|采集|验证)(.{2,})$/u)
  if (!pair) return -1
  return parts.findIndex(p => {
    const start = p.indexOf(pair[1])
    return start >= 0 && p.slice(start + pair[1].length).includes(pair[2])
  })
}

function best(rows, retired) {
  if (!rows.length) return
  const rank = rows.reduce((n, r) => Math.max(n, specificity(r)), 0)
  const live = rows.filter(r => specificity(r) === rank && !retired.has(r.digest))
  if (!live.length) throw new Error('该知识版本已停用，请重新核对')
  if (live.length !== 1) throw new Error('存在多个同等适用的团队知识条目，请在本次核验条件中选择所需指南')
  return live[0]
}

function routeGuides(rows, revoked, targets, domain, scope, selections) {
  const retired = new Set(revoked.map(r => r.digest))
  const candidates = rows.filter(r => fits(r, scope) && (sameTopic(r, domain) || sharedGuide(r)))
  if (selections) {
    const chosen = selections.map(({articleId, digest}) => {
      const row = candidates.find(r => r.articleId === articleId)
      if (!row) throw new Error('指定团队知识与当前专题或适用范围不匹配')
      if (digest && row.digest !== digest) throw new Error('团队指南版本已变化，请重新展开核验条件并选择。')
      return row
    })
    return targets.map(() => chosen)
  }

  // Resolve versions and scope per distinct action, not across unrelated
  // actions. Conflicting editions must be disambiguated by the user.
  const groups = new Map()
  for (const r of candidates) {
    if (restricted(r) || Boolean(r.operation_digest) !== Boolean(r.quality_digest)) continue
    const key = JSON.stringify([r.topic.toLowerCase(), operationTitle(r, domain)])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  }
  return targets.map(target => {
    const parts = targetText(target)
    const hits = []
    for (const group of groups.values()) {
      const pos = matchTitle(group[0], domain, parts)
      if (pos >= 0) hits.push({ pos, row: best(group, retired) })
    }
    // Domain and scope determine eligibility, never the requested action.
    return hits.sort((a,b) => a.pos - b.pos).map(hit => hit.row)
  })
}

function publicBinding({digest, topic, articleId, revision, title, category, deployment, model, version, git_commit, git_source_commit}) {
  return {digest, topic, articleId, revision, ...(git_commit && {git_commit,git_source_commit}), ...(title && {title}), ...(category && {category}),
    ...(deployment && {deployment}), ...(model && {model}), ...(version && {version})}
}

export async function bindTeamGuide(provider, { dataRoot, targets, environment, articleId, selections }) {
  const domain = targets[0]?.domain
  // A guide topic is a display label, never a directory or a pre-read grant.
  const requested = selections || (articleId ? [{ articleId }] : null)
  if (!provider || !validGuideTopic(domain) ||
      !targets.every(t => t.domain === domain) || (!requested && !await needsSkillLearning(dataRoot, targets))) return
  const hub = await provider()
  if (!hub || hub.local) return
  const scope = {
    deployment: String(environment.deployment || '').trim(),
    array_model: String(environment.array_model || '').trim(),
    firmware_version: String(environment.firmware_version || environment.product_version || environment.version || '').trim(),
  }
  let routes, docs
  if (hub.bindForTask) {
    docs = await hub.bindForTask((rows, revoked) => {
      routes = routeGuides(rows, revoked, targets, domain, scope, requested)
      if (routes.some(list => list.length > MAX_TEAM_GUIDES)) throw new Error('匹配指南过多，请手选每个目标所需的指南（至多 12 篇）')
      return [...new Map(routes.flat().map(r => [r.digest, r])).values()]
    })
  } else {
    // Older injected providers have only the single-guide interface.
    docs = []
    for (const selection of requested || [{}]) {
      const selected = await hub.bind(domain, selection.articleId ? {...scope, articleId:selection.articleId} : scope)
      if (!selected) return
      if (!requested) {
        routes = routeGuides([selected], [], targets, domain, scope)
        if (!routes.some(route => route.length)) return
      }
      checkScope(selected, domain, scope)
      if (selection.articleId && selection.articleId !== selected.articleId) throw new Error('指定团队知识与返回条目不匹配')
      if (selection.digest && selected.digest !== selection.digest) throw new Error('团队指南版本已变化，请重新选择。')
      const current = await hub.content(selected.digest, true)
      checkScope(current, domain, scope)
      if (selected.digest !== current.digest || selected.articleId !== current.articleId || selected.revision !== current.revision) {
        throw new Error('团队知识版本已变化，已停止核验')
      }
      docs.push(current)
    }
    routes ??= targets.map(() => docs)
  }
  if (!docs.length) return
  const pages = docs.map(doc => {
    checkScope(doc, domain, scope)
    if (typeof doc.body !== 'string' || !doc.body.trim() || doc.body.length > 20000) {
      throw new Error('团队知识正文为空或超出完整核对范围')
    }
    return { binding: publicBinding(doc), body: doc.body }
  })
  const byDigest = new Map(pages.map(page => [page.binding.digest, page]))
  const perTarget = routes.map(rows => {
    const selected = rows.map(row => byDigest.get(row.digest))
    if (selected.some(page => !page)) throw new Error('团队知识不完整，请重新选择')
    if (selected.reduce((n, p) => n + p.body.length, 0) > MAX_GUIDE_TEXT) throw new Error('所选指南合计超过 60,000 字符，请减少篇数')
    return selected
  })
  const bindings = pages.map(({ binding }) => binding)
  if (targets.length > 1) {
    for (const [i, selected] of perTarget.entries()) {
      for (const { binding } of selected) {
        binding.targets ??= []
        const { target_key, original_key, variant_index } = targets[i]
        binding.targets.push({ target_key: original_key || target_key,
          ...(variant_index != null && { variant_index }) })
      }
    }
  }
  const digests = bindings.map(b => b.digest)
  // Share a pending check only within this task. No completed response or
  // cached publication can authorize the next request. Never retry device I/O.
  let checking
  const verify = async signal => {
    const backoff = [250, 750]
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted()
      let rows
      try {
        rows = hub.checkBindings ? await hub.checkBindings(digests) : await Promise.all(digests.map(d => hub.checkBinding(d)))
      } catch (error) {
        const offline = error.code === 'CODEHUB_GIT_UNAVAILABLE' ? error.retryable :
          ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code)
        if (!offline || attempt >= backoff.length) throw error
        await delay(backoff[attempt], undefined, { signal })
        continue
      }
      for (const [i, pin] of bindings.entries()) {
        const doc = rows[i]
        checkScope(doc, domain, scope)
        if (doc.digest !== pin.digest || doc.revision !== pin.revision || doc.articleId !== pin.articleId) {
          throw new Error('团队知识版本已变化，已停止核验')
        }
      }
      return
    }
  }
  return {
    ...pages[0], bindings, perTarget,
    check(signal) {
      return checking ??= verify(signal).finally(() => { checking = null })
    },
  }
}
