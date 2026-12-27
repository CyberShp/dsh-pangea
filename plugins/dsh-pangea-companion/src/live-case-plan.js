// Source-neutral representation. Keep every original instruction for the
// verifier. Only the first independent observation may be lowered to a read.
// No tool names, case keys, expected values or device readings choose its object.
const asList = value => value == null ? [] : Array.isArray(value) ? value : [value]
const clauses = text => text.split(/[。！；，,;\n]+/u).map(x => x.trim()).filter(Boolean)
const readVerb = /^(?:只读|查询|查阅|查看|读取|获取|采集|检查|核对|核实|查找|观察|读出|读回|回读|查出|查|读|取出|取|read\b|query\b|get\b|show\b|inspect\b|check\b)/i
const prior = /^(?:请|首先|先|第一步|开始时|直接|只读(?=\s*(?:查询|查看|检查|读取|采集|观察))|仅仅|仅|只(?!读)|单独|一次性|在\s*host\s*(?:上|端)?|通过\s*host\s*|依次|按顺序|顺序|逐个|逐一|按序|分别|先后|first\b)\s*/i
const objectName = /^[A-Za-z0-9][\w-]{0,63}$/
const reserved = /^(?:host|array|all|any|id|name|object|target|unknown|undefined|null|none|or|and|the|a|an|only|not|from|on|for|of|to|if|unless|no|before|after|wait|when|without|status|read|query|get|show|inspect|check)$/i
const ordered = /依次|按顺序|顺序|逐个|逐一|按序|先后/
const modify = /写入|删除|下发|设置|设为|调到|调整|改为|改成|修改|改变|变更|更新|创建|切换|恢复|还原|复原|登记|重置|重启|重试|重发|\b(?:write|set|put|create|change|delete|restore|restart|retry)\b/i
const control = /批准|审批|签发|许可|申请|放行|值班|确认后|人工|手动|另行|接手|核准|通知|工单|口令|凭据|预读|提前|预取|禁止访问|仅供|演练|模拟执行|跳过|暂停|稍后|暂缓|延时|延迟|等候|等待|当且仅当|前置检查|先要|暂时|禁止接触|暂未|尚未|时机|维护窗|待命|待定|暂不|未获|未经|未授权|先决|准备好|就绪后|同步执行|并发|并行|定时|到达后|[秒分时]后|时间窗|(?:授权|授权书)(?:前|后|时|方可)|\b(?:wait|approval|permission|pending|until|unless|before|after|manual|delay|skip|authorization|dry.run)\b/i
const exclusion = /之外|以外|排除|除外|而非|不是|换成|改查|改用|另一个|任选|任一|任意|其他|其它|所有|全部|或者|或|\b(?:except|instead|either|or|all|not)\b/i
const negation = /禁|勿|不|没|未|无须|无需|别|仅供|拒绝|取消|限制|排除|等候|暂|不得|\b(?:no|not|never|disabled|denied|without|forbidden)\b/i
const subject = /^(?:(?:一下|一次|测试|指定|目标|本次|当前|名为|编号为|对象名|实例|节点|设备|对象|名称|编号|资源|ID\b|object\b|target\b)\s*[:：=]?\s*){0,5}/iu
const candidate = /^([A-Za-z0-9][\w-]{0,63})(?=$|[\s的与和、及，。；,]|上|当前|状态|对应|并|已|实际|现有|提交|本次|中)/u
const label = /^[\p{L}][\p{L}\p{N}_-]{0,63}$/u
const punctuation = /[\r\n;&|<>$()[\]{}*?\\/#=~%]/
const empty = value => !value || (Array.isArray(value) && !value.length)
const identifiers = s => s.match(/[A-Za-z0-9][\w-]*/g) || []
const idSafe = s => objectName.test(s) && !reserved.test(s)

function consume(input, expression) {
  let rest = input
  for (let i = 0; i < 8; ++i) {
    const token = expression.exec(rest)?.[0]
    if (!token) break
    rest = rest.slice(token.length).trimStart()
  }
  return rest
}

const qualifier = /^(?:对象|当前|现有|已有|实际|已经|已提交|已生效|实时|现场|本次|最新|初始|基线|对应|提交|原始|的|上|中|两个|这两个|各自)\s*/
const genericField = /^(?:数值|读数|结果|当前值|值|数据|信息|记录|回显|字段|详情|现场值)$/
function parseFields(text) {
  const fields = []
  for (const raw of text.split(/\s*(?:和|与|及|、|\band\b)\s*/u)) {
    const field = consume(raw.trim(), qualifier)
    if (!field || genericField.test(field)) continue
    if (!label.test(field) || field.includes('的')) return
    fields.push(field)
  }
  return fields
}

function simpleRead(action) {
  if (!action || action.length > 1024 || punctuation.test(action) || control.test(action) || modify.test(action)) return
  const [head, ...notes] = clauses(action.replace(/^(请|首先|先|第一步|在\s*host\s*上)[，,]\s*/i, '$1'))
  if (!head || /^(?:[，。；,;]|\s*$)/.test(action) || guarded.test(head) || exclusion.test(head) || negation.test(head)) return
  const front = consume(head, prior)
  const read = readVerb.exec(front)
  if (!read) return
  let body = front.slice(read[0].length).trim().replace(/^(?:在\s*)?host\s*(?:端|上)(?:的)?\s*/i, '').replace(subject, '')
  const name = candidate.exec(body)?.[1]
  if (!name || !idSafe(name)) return
  const objects = [name]
  body = body.slice(name.length).trim()
  if (ordered.test(head)) {
    while (objects.length < 16) {
      const next = /^(?:和|与|及|、|and\b)\s*/iu.exec(body)
      if (!next) break
      const rest = body.slice(next[0].length).replace(subject, '')
      const other = candidate.exec(rest)?.[1]
      if (!other || !idSafe(other) || objects.includes(other)) return
      objects.push(other)
      body = rest.slice(other.length).trim()
    }
  }
  if (/^(?:和|与|及|、|and\b)/i.test(body)) return
  const parts = body.split(/(?:并且|并|然后|随后|同时)(?=记|核|保|检查|确认|留|对比|比对)/)
  const fields = parseFields(parts.shift())
  if (!fields) return
  notes.unshift(...parts)
  // Further clauses may describe what to record or how later steps depend
  // on this reading. Never run through a prerequisite or a second operation.
  for (const line of notes) {
    const condition = line.replace(/^仅当(?=.{1,80}(?:时|才)(?:可)?继续$)/, '')
    if (guarded.test(condition) || /禁|不得|勿|不要|不准|不能|方可|之前|前须|前需|以后|之后|先|读[取回]|查询|发起|执行|操作|访问|更换|再查|重查|再读|延后|若非|否则|只允许|须经|推迟|时刻|改期|延至|稍等|授权|改成|才可/.test(line)) return
    if (!/^(?:逐一|分别|依次|记录|记下|留下|保存|保留|取|获取|核对|核实|检查|确认|按|根据|对照|比较|比对|判断|查看|验证|仅当|当|若|如果|满足|不符|一致|此|到此|以|要求|应为|期望|并|将|读数|结果|状态|read\b|record\b|compare\b|verify\b)/i.test(line)) return
    if (/^(?:如果|若|当|仅当)/.test(line) && !/读数|结果|状态|数值|基线|继续/.test(line)) return
    if (identifiers(line).some(id => !objects.includes(id) && !/^(?:[A-Z_][A-Z_0-9]*|[0-9]+)$/.test(id))) return
  }
  return { objects, fields, ordered: objects.length > 1 }
}

// Evaluate restrictions separately from extraction. A candidate never gets
// authority from a natural-language reference to permission. The host grant,
// actual endpoint and reviewed Skill are checked independently at dispatch.
// A restriction must be understood in full. Unknown words in control
// clauses, unresolved subjects and compound permissions go to the worker.
// Word classes contain no device-specific fields, object IDs or commands.
const lexicon = {
  scope: '仅 仅限 仅在 仅对 限 限于 只 只限 专供 指定 指明 专有 专用 独占 专属 隔离 独立 其他 其它 别的',
  noun: '对象 实例 资源 目标 设备 节点 主机 测试 操作 业务 模拟 核验 条件 权限 范围 命令 动作',
  pronoun: '同一 该 此 其 所 本 每 各 一个 个 项 条 本次 这次 此次 这 上 当前 现场 实际 初始 原始',
  link: '是 为 在 到 至 及 和 与 的 按 对 从 将 向 可 可用 能 要 且 或 须 必须 仍 也 需 应 使用 发生 有 现 已 现已 并 同时',
  grant: '已授权 已授予 已获授权 已获得 已批准 已具备 已确认',
  observe: '只读 查询 读取 查看 查阅 读 查 访问 采集 取 获取 检查 探测 连接 执行',
  data: '结果 返回 读数 数值 值 读回 回读 基线 回执 受理 生效 实测 回显 缺失 缺证 证据 状态 原值 差异 成功 失败 记录 初值',
  compare: '符合 相符 一致 匹配 等于 满足 可用 不符 不符合 不满足 未满足 不一致 不可用 不相符 不足 不等 同样',
  later: '修改 变更 调整 更新 写入 设置 写 发起 请求 登记 还原 恢复 清理 复原 回收 幂等 重复 重试 重建 重发 重放 再次',
  verdict: '保留 注明 说明 记录 标记 推断 推测 猜测 判断 代替 替代 等同 代表 作为 掩盖 证实 发现',
  gate: '继续 再 停止 如果 若 一旦 遇到 即使 后 前 时 则 第一步 成立 有权 才',
  quantity: '一次 一次性 一 遍 次',
  deny: '禁止 严禁 不得 不应 不可 不允许 不能 不 未 无 无需 不需要 不用 勿',
  permit: '允许',
}
const classes = new Map(Object.entries(lexicon).flatMap(([role, words]) => words.split(' ').map(word => [word, role])))
const terms = new RegExp([...classes.keys()].sort((a, b) => b.length - a.length).join('|'), 'yu')
const actionAccess = /读|查|获取|探测|访问|操作|核验|执行|命令|请求|采集|设备|主机|连接|接触|拉取|实时|取数/
const guarded = /离线|历史|既有|缓存|本地|跳过|禁查|禁止|免查|禁止接触|后再|才可|需经|同意|允许后|授权|获准|获批|放行|禁止拉取|不允许|不能访问|不做|仅供|前提|只在|仅当|前置|窗口|延后|先行|先确认|先核对|仅限|勿|不得|推迟|\b(?:never|not|no|only if|must|require|offline|cached)\b/i
function tokensOf(line, { objects, fields }) {
  const result = []
  const names = fields.filter(f => /^[\p{Script=Han}]{1,32}$/u.test(f))
  for (let i = 0; i < line.length;) {
    if (/[\s、]/.test(line[i])) { i++; continue }
    const id = /^[A-Za-z0-9][\w-]*/.exec(line.slice(i))?.[0]
    if (id) {
      if (objects.includes(id)) result.push('object')
      else if (/^host$/i.test(id)) result.push('host')
      else return
      i += id.length
      continue
    }
    terms.lastIndex = i
    const word = terms.exec(line)?.[0]
    if (word) {
      result.push(classes.get(word))
      i += word.length
    } else {
      const field = names.find(f => line.startsWith(f, i))
      if (!field) return
      result.push('field')
      i += field.length
    }
  }
  return new Set(result)
}

function contextReason(target, observation) {
  const first = target.steps?.[0]
  const attributes = [target.title, first?.expected, ...asList(target.expected_results)]
  const pre = asList(target.preconditions)
  const conditions = asList(target.constraints)
  const cleanup = asList(target.cleanup)
  const all = [...attributes, ...pre, ...conditions, ...cleanup].filter(x => x != null)
  if (all.some(s => typeof s !== 'string' || s.length > 2048 || control.test(s))) return 'prerequisite'
  for (const s of attributes.filter(Boolean)) {
    if (guarded.test(s) || (negation.test(s) && actionAccess.test(s)) ||
        /(?:前|后|必须|才|待|须|只可|仅能|先).{0,6}(?:查询|读取|访问|取数|执行|登录)/.test(s)) return 'restricted_description'
  }
  for (const s of pre) {
    if (negation.test(s) || !/(?:专属|独占|专用|隔离|已授权|已获授权|已授予|已具备|已确认)/.test(s)) return 'prerequisite'
    for (const part of clauses(s)) {
      const words = tokensOf(part, observation)
      if (!words || words.has('deny') || words.has('permit')) return 'prerequisite'
      if (words.has('gate') && (!words.has('later') || words.has('observe'))) return 'prerequisite'
      if (words.has('observe') && !words.has('grant') && !words.has('scope')) return 'prerequisite'
    }
  }
  for (const s of cleanup) {
    for (const line of clauses(s)) {
      if (/^(?:none|read[- ]only)$/i.test(line)) continue
      const words = tokensOf(line, observation)
      if (!words || words.has('grant') || (words.has('observe') && !/^只读$/.test(line))) return 'restricted_cleanup'
      if (!words.has('later') && !/^(?:无|无需|只读)$/.test(line)) return 'unknown_cleanup'
    }
  }
  for (const s of conditions) {
    let afterRead = false
    for (const line of clauses(s)) {
      if (/^read[- ]only$/i.test(line)) continue
      const words = tokensOf(line, observation)
      if (!words || words.has('grant')) return 'unknown_constraint'
      const read = words.has('observe')
      if (/(?:如果|一旦|若)/.test(line)) {
        if (read || !words.has('data') && !words.has('compare')) return 'prerequisite'
        afterRead = true
      }
      if (words.has('deny') && read) {
        // Exempt only exclusions of other objects or further reads after
        // an observation. A prohibition against the current read wins.
        if (!/^(?:禁止|严禁|不得|不允许)(?:访问|查询|读取|操作)(?:其他|其它|别的)对象$/.test(line) &&
            !(afterRead && /继续|再次/.test(line) && !/首次|第一/.test(line))) return 'restricted_read'
      }
      if (read && /前|后|才|停止|再次|继续|时|重发|禁止/.test(line) && !afterRead &&
          !/^(?:禁止|严禁|不得|不允许)(?:访问|查询|读取|操作)(?:其他|其它|别的)对象$/.test(line)) return 'prerequisite'
      if (/^(?:仅|只)(?:允许|可|能)?(?:修改|变更|写|恢复)/.test(line)) return 'scope_mismatch'
      if (!read && (words.has('permit') || words.has('scope')) && words.has('later') && !words.has('deny')) return 'scope_mismatch'
      if (words.has('scope') && !read && !words.has('object') && !words.has('host') && !/对象/.test(line)) return 'scope_mismatch'
      if (!(read || words.has('data') || words.has('later') || words.has('scope') || words.has('verdict') || afterRead)) {
        return 'unknown_constraint'
      }
    }
  }
}

const role = action => /恢复|还原|复原|清理/.test(action) && !/登记/.test(action) ? 'restore'
  : modify.test(action) ? 'change' : 'review'

export function planCase(target) {
  const steps = asList(target.steps).map((raw, i) => {
    const action = typeof raw === 'string' ? raw : raw?.action
    const expected = typeof raw === 'object' ? raw?.expected : undefined
    const step = { step_index: i + 1, action, ...(expected != null ? { expected } : {}) }
    const read = typeof action === 'string' && simpleRead(action.trim())
    if (read) return { ...step, kind: 'read', ...read }
    return { ...step, kind: typeof action === 'string' ? role(action) : 'review' }
  })
  const first = steps[0]
  let reason
  const raw = target.steps?.[0]
  if (target.observation) {
    // A dedicated validator checks that this is an exact structured snapshot.
    if (first) Object.assign(first, { kind: 'read', objects: [target.observation.object], fields: [target.observation.field] })
  } else if (first?.kind !== 'read' || !Array.isArray(target.steps) ||
    (typeof raw !== 'string' && Object.keys(raw || {}).some(key => !['action', 'expected'].includes(key)))) {
    reason = 'ambiguous_action'
  } else {
    reason = contextReason(target, first)
  }
  if (!reason && [target.variants, target.observability, target.external_observation, target.trigger, target.instrumentation,
    target.verification_goal, target.exclusion_condition, target.missing_execution_conditions, target.entry, target.tool_notes]
    .some(value => !empty(value))) reason = 'requires_review'
  return {
    target_key: target.target_key, domain: target.domain, title: target.title,
    ...Object.fromEntries(['case_key', 'case_hash', 'source_run_id', 'variant_index', 'observation', 'variants',
      'observability', 'verification_goal', 'entry', 'tool_notes', 'trigger', 'external_observation',
      'exclusion_condition', 'missing_execution_conditions', 'instrumentation', 'test_level']
      .filter(key => target[key] != null).map(key => [key, target[key]])),
    preconditions: asList(target.preconditions), steps, expected_results: asList(target.expected_results),
    constraints: asList(target.constraints), cleanup: asList(target.cleanup),
    first_read: reason || !first ? { status: 'review', reason: reason || 'missing_steps' } :
      { status: 'candidate', step: 1, object: first.objects[0], fields: first.fields },
  }
}
