// Credentials and executable paths belong to the host. The scheduler only sees
// approved provider fingerprints, frozen manifests and normalized receipts.
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { writeTaskStoreFile } from './task-store.js'
import { buildSkillRequest, injectionPipeline } from './fault-injection-workbench.js'
import { BuildPackageStore, safeName } from './build-package-store.js'
import { parameterSchema, parameterValues } from './build-parameters.js'
import { agentErrors, buildProvider, executionOf, fetchSkill, hasAgent, providerOptions } from './build-provider-options.js'
import { updateAdmission } from './update-admission.js'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_.+-]{1,120}$/.test(value) &&
  !/^(?:sk-|token|password|secret|bearer)/i.test(value)
const active = state => ['submitting', 'queued', 'running'].includes(state)
const terminal = state => !active(state) && state !== 'paused'
const actions = ['start', 'status', 'artifacts', 'cancel']
const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { statusCode, pipeline: true }) }
const changed = () => fail('构建设置或记录已变化，请刷新后再操作。')
const mismatch = () => fail('流水线回执或实际构建版本不匹配，产物未登记。', 422)
const stale = '出包记录已变化，已停止自动处理。'
const pause = (job, message) => Object.assign(job, { state: 'paused', message })
const validHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
// Defaults are editable. They must never invalidate an existing job or
// prevent retrieval of a frozen object. The Skill ID covers its declaration.
const bindingKey = binding => binding && digest([binding.provider_id, binding.tools,
  ...(binding.execution === 'agent' ? [executionOf(binding)] : []),
  ...(binding.main_package ? [binding.main_package] : [])])

function selectExecution(provider, input) {
  if (provider.protocol_id) return { protocol_id: provider.protocol_id }
  if (provider.execution !== 'agent') return {}
  if (!hasAgent(provider, input.agent_provider)) fail('请选择此 Skill 可用的外部 Agent。')
  return { execution: 'agent', agent_provider: input.agent_provider }
}

// Keep the downloader out of the CI identity. Replacing it must not change
// the original job, MCP tool selection, package rule or permission to start.
function guardRows({ binding, fetch_binding: fetch = { mode: 'follow' } }) {
  if (fetch.mode === 'follow') return binding ? [binding] : []
  const rows = binding ? [{ ...binding, fetch_disabled: true }] : []
  if (fetch.mode === 'skill') rows.push({
    kind: 'skill', provider_id: fetch.provider_id, provider: fetch.provider, tools: {},
    fetch: true, fetch_only: true, build_provider_id: binding?.provider_id || '', ...executionOf(fetch),
    ...(fetch.protocol_id && { protocol_id: fetch.protocol_id }),
  })
  return rows
}
const stamp = () => new Date().toISOString()
const variants = ['debug', 'hitest', 'product', 'asan']
const transient = new Set(['BUILD_TIMEOUT', 'PLATFORM_NETWORK', 'ARTIFACT_QUERY_FAILED', 'CHECKOUT_QUERY_FAILED', 'FETCH_NETWORK'])
const trackingInterrupted = new Set(['BUILD_NOT_BOUND', 'BUILD_BINDING_MISMATCH', 'INVALID_STATE_DIR'])
const rejected = {
  INVALID_BUILD_PARAMETERS: '构建服务拒绝了本次参数，请检查后重新构建。',
  INVALID_STATE_DIR: '构建状态目录不可用，请检查工作台数据目录。',
  BUILD_NOT_BOUND: '平台未绑定本次构建，请检查构建服务。',
  BUILD_BINDING_MISMATCH: '平台绑定与原构建不一致，请恢复原绑定。',
  REQUEST_CONFLICT: '请求号与原提交清单冲突，已停止提交。',
  ARTIFACT_AMBIGUOUS: '主包规则未唯一匹配，请检查包含和排除规则。',
  CHECKOUT_MISMATCH: '实际检出与提交清单不符，产物未登记。',
}

// An ordinary Skill might have submitted the build even if its reply was
// lost. Unlike a protocol adapter it cannot guarantee request_id deduplication.
function stopUnconfirmedStart(job, code) {
  const known = Object.hasOwn(agentErrors, code)
  const detail = known ? agentErrors[code] : code === 'BUILD_TIMEOUT' ? 'Agent 启动构建超时。' : '未确认 Agent 的提交结果。'
  job.state = 'rejected'
  job.error_code = known || code === 'BUILD_TIMEOUT' ? code : 'BUILD_AGENT_UNCONFIRMED'
  job.message = detail + '已停止自动重试，请先核对远端是否已提交，再决定是否重新构建。'
}

function mainPackageRule(rule, provider) {
  if (rule == null) return
  const shape = provider.main_package
  if (provider.kind !== 'skill' || !shape || !variants.includes(rule.variant)) fail('当前构建服务不支持该主包规则。')
  const result = { variant: rule.variant }
  for (const key of ['include', 'exclude']) {
    const entries = rule[key]
    if (!Array.isArray(entries) || (key === 'include' && !entries.length) ||
        entries.length > (shape[key] === 'string' ? 1 : 32) ||
        entries.some(x => typeof x !== 'string' || !x.trim() || x.length > 512 || /[\x00-\x1f]/.test(x)))
      fail('请核对主包匹配规则，每行填写一项。')
    result[key] = entries.map(x => x.trim())
  }
  return result
}

function configuredDefaults(binding, fields) {
  if (!fields) {
    if (binding.parameter_defaults !== undefined) fail('此构建服务没有声明可配置的构建参数。')
    return
  }
  if (binding.main_package && fields.some(field => field.key === 'build_variant'))
    fail('已由构建参数选择变体，请移除固定主包规则。')
  // An explicit empty dictionary also records removal of optional defaults.
  const values = binding.parameter_defaults === undefined
    ? Object.fromEntries(fields.filter(field => Object.hasOwn(field, 'default')).map(field => [field.key, field.default]))
    : binding.parameter_defaults
  return parameterValues(fields, values, { partial: !binding.allow_agent })
}

function startParameters(fields, binding, input, previous, agent) {
  if (input.parameters !== undefined && (!fields || agent))
    fail('此入口不允许传入构建参数。', 400)
  if (!fields) return
  const last = previous?.provider_id === binding.provider_id ? previous.start_input?.parameters : undefined
  const values = input.parameters === undefined ? last ?? binding.parameter_defaults : input.parameters
  return parameterValues(fields, values)
}

function selection(binding, providers) {
  const provider = providers.find(p => buildProvider(p) && p.id === binding?.provider_id)
  if (!provider || !validHash(provider.id)) fail('服务不可用或已更改，请重新选择构建服务。')
  if (binding.allow_agent && provider.modelInvocable === false) fail('所选 Skill 仅允许手动执行。')
  const tools = {}
  for (const action of actions) {
    const name = binding.tools?.[action]
    if (!name && action === 'cancel') continue
    if (typeof name !== 'string' || !provider.tools.includes(name) ||
        (provider.kind === 'skill' && name !== action) || Object.values(tools).includes(name))
      fail('请为各项操作选择不同的可用工具。')
    tools[action] = name
  }
  const { poll_seconds, timeout_minutes, allow_agent } = binding
  if (!Number.isInteger(poll_seconds) || poll_seconds < 5 || poll_seconds > 3600 ||
      !Number.isInteger(timeout_minutes) || timeout_minutes < 1 || timeout_minutes > 1440 ||
      typeof allow_agent !== 'boolean') fail('轮询、超时或自动启动设置无效。')
  const fields = provider.kind === 'skill' ? parameterSchema(provider.parameters) : undefined
  const parameter_defaults = configuredDefaults(binding, fields)
  const main_package = mainPackageRule(binding.main_package, provider)
  return { fields, binding: { provider_id: provider.id, kind: provider.kind, provider: provider.name,
    ...selectExecution(provider, binding),
    ...(fields && { parameter_defaults }),
    ...(provider.kind === 'skill' && provider.fetch && { fetch: true }), ...(main_package && { main_package }),
    tools, poll_seconds, timeout_minutes, allow_agent } }
}

function checkoutEvidence(receipt, manifest, parameters) {
  const rows = receipt.repositories
  if (!Array.isArray(rows) || !rows.length || rows.length > 257) mismatch()
  const expected = new Map(manifest.repositories.map(r => [r.repo_id, r]))
  // Only a positively identified MANIFEST-only checkout gets the limited
  // evidence label. Never substitute the submitted commits for SCM evidence.
  const manifestOnly = rows.length === 1 && /^manifest$/i.test(rows[0]?.repo_id)
  const seen = new Set()
  const checkout_repositories = rows.map(row => {
    const { repo_id, branch, commit } = row || {}
    const meta = /^manifest$/i.test(repo_id)
    if (!validId(repo_id) || seen.has(repo_id) || typeof commit !== 'string' ||
        !/^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(commit) ||
        (branch != null && (typeof branch !== 'string' || branch.length > 512 || /[\s\x00-\x1f]/.test(branch)))) mismatch()
    const match = expected.get(repo_id)
    if (meta && branch && parameters?.manifest_branch && parameters.manifest_branch !== branch) mismatch()
    if ((!match && !meta) || (match && (match.commit !== commit.toLowerCase() || match.branch !== branch))) mismatch()
    seen.add(repo_id)
    expected.delete(repo_id)
    return { repo_id, branch: branch || '', commit: commit.toLowerCase() }
  })
  if (!manifestOnly && expected.size) mismatch()
  return { checkout_repositories, checkout_status: manifestOnly ? 'unverified' : 'verified' }
}

function normalizedArtifacts(receipt, expectedVariant) {
  if (!Array.isArray(receipt.artifacts) || !receipt.artifacts.length || receipt.artifacts.length > 64) mismatch()
  const seen = new Set()
  return receipt.artifacts.map((item, index) => {
    const { package_id, artifact_ref, file_name, total_bytes } = item || {}
    const package_sha256 = typeof item?.package_sha256 === 'string' ? item.package_sha256.trim().toLowerCase() : ''
    if (!validId(package_id) || !validHash(package_sha256) || !validId(artifact_ref) || seen.has(package_id)) mismatch()
    seen.add(package_id)
    // A job-level variant describes the selected main package only. Attachments
    // may be a different build or have no declared variant at all.
    const reports = [item.build_variant, item.variant]
    if (index === 0) reports.push(receipt.build_variant)
    const declared = reports.filter(value => value != null && value !== '')
    const reported = declared[0]
    if (index === 0 && declared.some(value => value !== (expectedVariant || reported))) mismatch()
    return { package_id, package_sha256, artifact_ref, ...(safeName(file_name) && { file_name }),
      ...(variants.includes(reported) && { reported_variant: reported }),
      ...(Number.isSafeInteger(total_bytes) && total_bytes > 0 && { total_bytes }) }
  })
}

// Recheck the complete selection (including other Runs) immediately before
// submission and again before publishing. No repository location is sent.
function snapshot(build) {
  const manifest = buildSkillRequest(build)
  if (!manifest || manifest.repositories.length > 256 ||
      manifest.repositories.some(r => !validId(r.repo_id) || r.branch.length > 512)) fail('请先确认所有仓库已推送，且出包清单符合构建协议。')
  const members = build.items.map(({ run_id, task_id, result_sha256, active_point_ids }) =>
    [run_id, task_id, result_sha256, active_point_ids])
  return { manifest, fingerprint: digest([manifest, members]) }
}

export function currentDelivery(task, buildId, item) {
  const points = task.point_state
  return task.latest_pushed_build?.build_id === buildId &&
    (!points?.build_id || points.build_id === buildId) &&
    (!points?.revised || points.active_point_ids?.length > 0) &&
    (!item.result_sha256 || item.result_sha256 === task.result_sha256)
}

async function readJson(file, fallback) {
  let stat
  try { stat = await lstat(file) } catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
  if (!stat.isFile() || stat.nlink !== 1) fail('构建存储路径无效。')
  return JSON.parse(await readFile(file, 'utf8'))
}

export class BuildAutomation {
  constructor(ctx, service, { home = process.env.DSH_HOME, root = process.env.PANGEA_DATA_ROOT } = {}) {
    this.ctx = ctx
    this.service = service
    this.root = root && resolve(root)
    // Keep authorization and recovery outside the workspace. An imported
    // project cannot grant itself permission or plant a pending start request.
    this.home = home && root && resolve(home)
    this.dir = this.home && join(this.home, 'dsh-pangea-companion', 'builds-' + digest(this.root))
    this.timers = new Map()
    this.locks = new Map()
    this.controller = new AbortController()
    this.packages = new BuildPackageStore(this)
    this.publishing = new Map()
  }
  bindingMatches(job, binding) { return job.binding_key === bindingKey(binding) }
  async resolveBuildPackage(root, receipt) {
    if (!this.dir || !receipt?.auto_request_id) return null
    await this.scope(root)
    return this.packages.resolve(receipt)
  }
  async withVerifiedBuildPackage(root, receipt, consume) {
    await this.scope(root)
    return this.packages.withVerified(receipt, consume)
  }
  async packageList(buildId) {
    const result = await this.packages.list(buildId)
    if (!result.packages.length || !this.verifications?.packageProgress) return result
    let progress
    try { progress = await this.verifications.packageProgress(this.root) }
    catch {
      for (const row of result.packages) row.progress_unavailable = true
      return result
    }
    for (const row of result.packages) {
      const record = progress?.get(row.request_id)
      if (!record || !['build_id', 'job_id', 'package_id', 'package_sha256'].every(k => record[k] === row[k])) continue
      const { deployment, verification, environments } = record
      Object.assign(row, { deployment, verification, environments })
    }
    return result
  }
  async scope(root) {
    if (!this.dir || !root || resolve(root) !== this.root || await realpath(this.root) !== this.root)
      fail('仅可在当前 Desktop 工作区使用自动构建。', 403)
    const base = join(this.home, 'dsh-pangea-companion')
    for (const dir of [this.home, base, this.dir]) {
      if (dir !== this.home) await mkdir(dir, { recursive: true, mode: 0o700 })
      if (await realpath(dir) !== dir) fail('构建存储目录无效。')
    }
  }
  async config() {
    const defaults = { revision: '0', binding: null, fetch_binding: { mode: 'follow' } }
    if (!this.dir) return defaults
    return { ...defaults, ...await readJson(join(this.dir, 'binding.json'), {}) }
  }
  async guard() {
    return guardRows(await this.config())
  }
  async providers(name) {
    const rows = await this.ctx.serial('pangea/build-providers', name ? { fetch_provider: name } : undefined)
    if (!Array.isArray(rows)) return [{ kind: 'issue', name: '服务发现', reason: '未收到宿主的服务列表，请刷新重试。' }]
    if (!rows.some(p => validHash(p?.legacy_id))) return rows
    const { binding, fetch_binding } = await this.config()
    return rows.map(row => {
      if (row.kind !== 'skill' || row.execution || !validHash(row.legacy_id)) return row
      // Keep the persisted provider ID (part of each frozen job) while the
      // host checks the executable digest. Never accept aliases from the form.
      const { legacy_id, ...provider } = row
      const saved = [binding, fetch_binding].find(b => b?.provider === row.name &&
        (b.protocol_id ? b.protocol_id === row.id : b.provider_id === legacy_id))
      return { ...provider, id: saved?.provider_id ?? row.id, protocol_id: row.id }
    })
  }
  async upgradeProtocolBindings() {
    return this.serial('settings', async () => {
      const config = await this.config()
      const old = [config.binding, config.fetch_binding].filter(b =>
        (b?.kind === 'skill' || b?.mode === 'skill') && !b.execution && !b.protocol_id)
      if (!old.length) return
      const providers = await this.providers()
      let updated = false
      for (const b of old) {
        const exact = providers.find(p => p.protocol_id && p.id === b.provider_id && p.name === b.provider)
        if (!exact) continue
        b.protocol_id = exact.protocol_id
        updated = true
      }
      if (updated) await writeTaskStoreFile(join(this.dir, 'binding.json'), JSON.stringify(config))
    })
  }
  async selectFetch(value) {
    const mode = value?.mode
    if (mode === 'follow' || mode === 'manual') return { mode }
    if (mode !== 'skill' || !validHash(value.provider_id)) fail('请选择有效的构建包获取方式。', 400)
    const skill = (await this.providers()).find(p => fetchSkill(p) && p.id === value.provider_id)
    if (!skill) fail('所选取包 Skill 不可用或已更改，请刷新后重新选择。')
    return { mode, provider_id: skill.id, provider: skill.name, ...selectExecution(skill, value) }
  }
  async fetchAvailable(fetch) {
    // The package page polls while downloading. Inspect just the selected
    // bundle once per snapshot, never all connectors or one scan per row.
    const rows = await this.providers(fetch.provider).catch(() => [])
    return rows.some(p => fetchSkill(p) && p.id === fetch.provider_id && p.name === fetch.provider &&
      (fetch.execution === 'agent' ? hasAgent(p, fetch.agent_provider) : p.execution !== 'agent'))
  }
  async serial(key, work) {
    const previous = this.locks.get(key)
    const pending = Promise.resolve(previous).catch(() => {}).then(() => {
      if (this.controller.signal.aborted) fail('后台已停止。')
      return work()
    })
    this.locks.set(key, pending)
    try { return await pending } finally { if (this.locks.get(key) === pending) this.locks.delete(key) }
  }
  async bind(input) {
    return this.serial('settings', async () => {
      const old = await this.config()
      if (old.revision !== input.revision) changed()
      let { binding, fetch_binding } = old
      if (input.action === 'pipeline-fetch-bind') fetch_binding = await this.selectFetch(input.fetch_binding)
      else binding = input.binding === null && input.action === 'pipeline-bind'
        ? null : selection(input.binding, await this.providers()).binding
      if (input.action === 'pipeline-check') return { compatible: true }
      const config = { binding, fetch_binding, revision: randomUUID() }
      await writeTaskStoreFile(join(this.dir, 'binding.json'), JSON.stringify(config))
      this.ctx.emit('pangea/build-guard-changed', guardRows(config))
      await this.serial('package-controls', () => this.packages.bindingChanged(config))
      if (bindingKey(old.binding) !== bindingKey(binding)) {
        // schedule replaces a timer. Iterate a snapshot, never the live Map.
        for (const id of [...this.timers.keys()]) this.schedule(id, 0)
      }
      return config
    })
  }
  file(id) { return join(this.dir, digest(id) + '.json') }
  async history(id) {
    const jobs = await readJson(this.file(id), [])
    if (!Array.isArray(jobs) || jobs.some(j => j.build_id !== id || !validId(j.request_id))) fail('构建历史已损坏。')
    return jobs
  }
  async persist(jobs) {
    jobs[0].updated_at = stamp()
    await writeTaskStoreFile(this.file(jobs[0].build_id), JSON.stringify(jobs))
  }
  describe(job, binding) {
    const { fingerprint, binding_key, deadline, agent, pending_artifacts, package_pending, package_context, start_input, input_digest, ...publicFields } = job
    return { ...publicFields, ...(start_input?.parameters && { parameters: structuredClone(start_input.parameters) }),
      can_cancel: !!(!pending_artifacts && job.build_state !== 'succeeded' && job.job_id && !terminal(job.state) &&
      binding?.tools.cancel && bindingKey(binding) === binding_key) }
  }
  async validateTask(input) {
    const { run_id, task_id, build_id } = input
    if (![run_id,task_id,build_id].every(id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id)))
      fail('任务或出包标识无效。')
    const build = await this.service.readBuild(this.root, build_id)
    const task = await this.service.read(this.root, run_id, task_id)
    injectionPipeline(task, build)
    return build
  }
  async request(root, input, agent = false) {
    try {
      await this.scope(root)
      const { view, action, build_id } = input
      if (view === 'pipeline-packages') return await this.packageList(build_id)
      if (view === 'pipeline-config') {
        const [config, providers] = await Promise.all([this.config(), this.providers()])
        return { ...config, ...providerOptions(providers) }
      }
      if (view === 'pipeline-jobs') {
        await this.validateTask(input)
        const { binding } = await this.config()
        return { jobs: (await this.history(build_id)).map(job => this.describe(job, binding)) }
      }
      updateAdmission(this.ctx)?.assertOpen()
      if (action !== 'pipeline-start' && input.parameters !== undefined)
        fail('只有发起新的构建时才能设置参数。', 400)
      if (action === 'pipeline-packages-config' || action?.startsWith('pipeline-package-')) {
        await this.serial('package-controls', () => this.packages.action(input))
        return { ok: true }
      }
      if (['pipeline-check','pipeline-bind','pipeline-fetch-bind'].includes(action)) return await this.bind(input)
      if (!['pipeline-start','pipeline-refresh','pipeline-resume','pipeline-cancel'].includes(action)) fail('未知构建操作。')
      await this.validateTask(input)
      return await this.serial('job:' + build_id, () => this.advance(build_id, input, agent))
    } catch (e) {
      if (e.pipeline) throw e
      if (e.code === 'INVALID_BUILD_PARAMETERS') fail(e.message, 400)
      fail('无法读取构建记录或服务，请检查当前工作区和服务状态。')
    }
  }
  async invoke(job, action, input) {
    updateAdmission(this.ctx)?.assertOpen()
    const { binding } = await this.config()
    if (!binding || bindingKey(binding) !== job.binding_key ||
        (action === 'start' && job.agent && !binding.allow_agent)) changed()
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(binding.execution === 'agent' ? 120000 : 30000)])
    const call = { provider_id: binding.provider_id, action, tool: binding.tools[action], input, signal, agent: Boolean(job.agent),
      ...executionOf(binding),
      ...(binding.main_package && { main_package: binding.main_package }) }
    let result
    try { result = await this.ctx.serial('pangea/build-invoke', call) }
    catch (error) { signal.throwIfAborted(); throw error }
    signal.throwIfAborted()
    if (!result) fail('构建服务暂不可用。')
    if (result.build_id !== job.build_id || result.request_id !== job.request_id ||
        !validId(result.job_id) || (job.job_id && result.job_id !== job.job_id)) mismatch()
    return result
  }
  async checkCurrent(build) {
    const index = await this.service.taskBuildIndex(this.root)
    for (const item of build.items) {
      const task = await this.service.read(this.root, item.run_id, item.task_id, { buildIndex: index })
      if (!currentDelivery(task, build.id, item)) fail('出包清单包含已失效或已被替换的打桩任务。')
    }
  }
  async step(jobs, cancel) {
    const job = jobs[0]
    const build = await this.service.readBuild(this.root, job.build_id)
    const { manifest, fingerprint } = snapshot(build)
    if (fingerprint !== job.fingerprint) return Object.assign(job, { state: 'mismatch', message: stale })
    const { build_id, request_id, job_id } = job
    const parameters = job.start_input?.parameters
    if (job.pending_artifacts) return this.publish(job, build)
    if (!job_id) {
      await this.checkCurrent(build)
      const payload = { ...manifest, request_id, ...(parameters && { parameters }) }
      if ((job.start_input && digest(job.start_input) !== digest(payload)) ||
          (job.input_digest && job.input_digest !== digest(payload))) mismatch()
      const result = await this.invoke(job, 'start', payload)
      if (result.state !== 'queued') mismatch()
      return Object.assign(job, { job_id: result.job_id, state: 'queued', progress: 0 })
    }
    const identity = { build_id, request_id, job_id }
    if (job.build_state !== 'succeeded') {
      let status = await this.invoke(job, cancel ? 'cancel' : 'status', identity)
      // A stop acknowledgement isn't a terminal state. Only status can
      // authorize artifacts, even when cancellation races a successful job.
      if (status.state === 'stop' || (cancel && status.state === 'succeeded')) {
        if (cancel) status = await this.invoke(job, 'status', identity)
        if (status.state === 'stop') {
          job.state = 'running'
          job.message = '停止请求已受理，等待平台确认最终状态。'
          return
        }
      }
      if (!['queued','running','succeeded','failed','cancelled'].includes(status.state)) mismatch()
      if (status.progress != null && (!Number.isFinite(status.progress) || status.progress < 0 || status.progress > 100)) mismatch()
      job.progress = status.progress
      job.build_state = status.state
      if (status.state !== 'succeeded') {
        job.state = status.state
        if (cancel && active(job.state)) job.message = '已请求取消，等待平台确认。'
        return
      }
      job.state = 'running'
      job.progress = 100
      delete job.retry_count
      await this.persist(jobs)
    }
    const receipt = await this.invoke(job, 'artifacts', identity)
    const evidence = checkoutEvidence(receipt, manifest, parameters)
    const artifacts = normalizedArtifacts(receipt, job.variant)
    if (artifacts[0].reported_variant) job.variant = artifacts[0].reported_variant
    const current = await this.service.readBuild(this.root, build_id)
    if (snapshot(current).fingerprint !== fingerprint || bindingKey((await this.config()).binding) !== job.binding_key) mismatch()
    // A later response may reorder or replace packages. Freeze the validated
    // receipt before writing the first of several independently locked tasks.
    job.checkout_status = evidence.checkout_status
    job.package_context = {
      repositories: manifest.repositories, ...evidence, variant: job.variant || 'platform',
      ...(parameters && { parameters }),
      ...(job.variant && !artifacts[0].reported_variant && { variant_source: parameters?.build_variant ? 'parameter' : 'rule' }),
      tasks: current.items.map(({ run_id, task_id }) => ({ run_id, task_id })),
    }
    job.pending_artifacts = artifacts
    job.state = 'running'
    await this.persist(jobs)
    await this.publish(job, current)
  }
  async publish(job, current) {
    const artifacts = job.pending_artifacts
    const live = await this.verifications?.listSummaries(this.root) ?? []
    const used = live.some(row => row.fault_injection_build_id === current.id)
    let written = 0
    for (const item of current.items) {
      if (bindingKey((await this.config()).binding) !== job.binding_key) changed()
      if (await this.service.registerPipelinePackage(this.root, current, item, job, artifacts[0], used)) written++
    }
    delete job.pending_artifacts
    job.artifacts = artifacts
    job.registered = written === current.items.length
    job.message = job.registered ? '已登记构建产物。' :
      '已登记 ' + written + '/' + current.items.length + ' 个任务。已保留已有登记、核验记录或更新的版本。'
    job.state = 'succeeded'
    job.progress = 100
  }
  async advance(id, input, agent = false) {
    const { binding, revision } = await this.config()
    const jobs = await this.history(id)
    let job = jobs[0]
    if (!input && (!job || !active(job.state))) return
    if (input?.action === 'pipeline-start') {
      if (!binding) fail('请先在「设置 → 流程绑定」选择构建服务。', 403)
      if (agent && !binding.allow_agent) fail('当前工作区未开启 Agent 自动启动构建，可在「设置 → 流程绑定」开启，也可以手动启动。', 403)
      if (!agent && input.revision !== revision) changed()
      // A model retry can only look up the existing run. A new attempt
      // requires the user's explicit selection of the previous receipt.
      if (agent && job) return { job: this.describe(job, binding) }
      if (!agent && input.request_id !== (job?.request_id || '')) changed()
      if (job && !terminal(job.state)) fail('此出包已提交，请先查询或恢复原任务。')
      const { fields, binding: selected } = selection(binding, await this.providers())
      if (selected.execution !== binding.execution) changed()
      const parameters = startParameters(fields, selected, input, job, agent)
      const build = await this.validateTask(input)
      if (agent && build.items.some(i => i.run_id !== input.run_id)) fail('跨分析的合成出包需人工确认。', 403)
      const { fingerprint, manifest } = snapshot(build)
      await this.checkCurrent(build)
      const request_id = randomUUID()
      const start_input = { ...manifest, request_id, ...(parameters && { parameters }) }
      const variant = parameters?.build_variant || selected.main_package?.variant
      job = { build_id: id, request_id, start_input, attempt: jobs.length + 1, agent, ...executionOf(selected),
        ...(parameters && { provider_id: selected.provider_id, input_digest: digest(start_input) }),
        ...(variant && { variant }),
        provider: binding.provider, binding_key: bindingKey(binding), fingerprint,
        state: 'submitting', created_at: stamp(), deadline: Date.now() + binding.timeout_minutes * 60000 }
      jobs.unshift(job)
      await this.persist(jobs)
    } else if (input) {
      if (!job || input.request_id !== job.request_id || terminal(job.state)) changed()
      if (job.binding_key !== bindingKey(binding)) fail('请恢复原构建服务及工具绑定后再操作。')
      if (input.action === 'pipeline-cancel') {
        if (job.build_state === 'succeeded' || job.pending_artifacts || !job.job_id || !binding.tools.cancel) fail('当前服务无法取消该任务。')
      } else if (input.action === 'pipeline-resume') {
        if (job.state !== 'paused') changed()
        job.deadline = Date.now() + binding.timeout_minutes * 60000
        delete job.retry_count
      } else if (job.state === 'paused') fail('跟踪已暂停，请先恢复。')
    }
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    delete job.message
    delete job.error_code
    const cancel = input?.action === 'pipeline-cancel'
    const agentStart = job.execution === 'agent' && !job.job_id
    // A restart may find the persisted intention after dispatch but before
    // the first receipt was saved. Only an explicit new attempt can submit.
    if (agentStart && input?.action !== 'pipeline-start') stopUnconfirmedStart(job)
    else if (!binding || job.binding_key !== bindingKey(binding)) pause(job, '原服务绑定已变化，恢复原绑定后可继续。')
    else if (!cancel && Date.now() >= job.deadline) pause(job, '跟踪超时，远端可能仍在运行。恢复后继续查询同一请求。')
    else {
      try {
        await this.step(jobs, cancel)
        delete job.retry_count
      }
      catch (e) {
        if (this.controller.signal.aborted) return
        const code = e.name === 'TimeoutError' ? 'BUILD_TIMEOUT' : e.code
        if (agentStart && !Object.hasOwn(rejected, code)) stopUnconfirmedStart(job, code)
        else if (Object.hasOwn(agentErrors, code)) {
          job.error_code = code
          pause(job, agentErrors[code])
        } else if (transient.has(code)) {
          job.error_code = code
          job.retry_count = (job.retry_count || 0) + 1
          if (job.retry_count <= 3 && Date.now() < job.deadline) {
            job.state = job.job_id ? 'running' : 'submitting'
            job.message = cancel ? '停止结果未知，将查询原作业状态。' :
              '服务暂不可用，将沿用原请求重试（' + job.retry_count + '/3）。'
          } else pause(job, '服务暂不可用，恢复跟踪将继续原请求。')
        } else if (job.job_id && trackingInterrupted.has(code)) {
          job.error_code = code
          pause(job, rejected[code] + '恢复跟踪将查询原作业，不会重复提交。')
        } else if (Object.hasOwn(rejected, code)) {
          Object.assign(job, { state: 'rejected', error_code: code, message: rejected[code] })
        } else if (e.pipeline && e.statusCode === 422 && job.job_id) Object.assign(job, { state: 'mismatch', message: e.message })
        else pause(job, job.job_id ? '未获得有效回执。请核对服务并恢复跟踪。' : '尚未确认提交结果。恢复时将复用原请求编号。')
      }
    }
    // Record CI success independently. A failed download must never resubmit
    // or pause the already completed pipeline.
    if (job.state === 'succeeded') {
      const pending = this.publishPackages(job, jobs)
      this.publishing.set(id, pending)
      try { await pending } finally { this.publishing.delete(id) }
    } else await this.persist(jobs)
    if (active(job.state)) this.schedule(id, Math.min(binding.poll_seconds * 1000, job.deadline - Date.now()))
    return { job: this.describe(job, binding) }
  }
  async publishPackages(job, jobs) {
    // On the first build the package store may load this very receipt from
    // disk. Record pending indexing before initialization even for MCP jobs.
    job.package_pending = true
    await this.persist(jobs)
    try {
      await this.packages.initialize()
      await this.serial('package-controls', () => this.packages.remember(job, true))
      if (job.package_pending) {
        delete job.package_pending
        await this.persist(jobs)
      }
    } catch { this.ctx.logger?.warn?.('构建回执已保存，构建包索引暂不可用。') }
  }
  schedule(id, delay) {
    if (this.controller.signal.aborted) return
    clearTimeout(this.timers.get(id))
    const timer = setTimeout(() => {
      this.timers.delete(id)
      this.serial('job:' + id, () => this.advance(id)).catch(() => {
        this.ctx.logger?.warn?.('自动构建跟踪中断，检查本机存储后刷新。')
      })
    }, Math.max(0, delay))
    timer.unref()
    this.timers.set(id, timer)
  }
  async restore() {
    if (!this.dir) return
    await this.scope(this.root)
    await this.upgradeProtocolBindings().catch(() => this.ctx.logger?.warn?.('尚未匹配旧版构建绑定，继续核对完整技能。'))
    await this.packages.initialize().catch(() => this.ctx.logger?.warn?.('本地构建包索引暂不可用。'))
    for (const file of await readdir(this.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue
      try {
        const [job] = await readJson(join(this.dir, file), [])
        if (job && active(job.state) && this.file(job.build_id) === join(this.dir, file)) this.schedule(job.build_id, 5000)
      } catch { this.ctx.logger?.warn?.('已跳过损坏的流水线记录。') }
    }
  }
  async stop() {
    this.controller.abort()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    await Promise.allSettled(this.locks.values())
    await this.packages.stop()
  }
}
