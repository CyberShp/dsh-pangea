import { readFile, unlink } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import {
  nextConnectionVersion, normalizeEnvironment, normalizeEndpointForStorage, redactEnvironment,
  resolveEndpointSecret, withConnectionWrite, writeConnectionFile,
} from './environment.js'
import { redactSwitchProfile } from './switch-profiles.js'
import { endpointHost } from './ssh.js'

const roles = ['host', 'array', 'switch']
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(value)
const clean = value => typeof value === 'string' ? value.trim() : ''

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}
function conflict() {
  fail('设备连接已变更，请刷新后重新选择', 409)
}

function validateDraft(draft) {
  const { id, kind, name, endpoint, create } = draft || {}
  const prefix = kind === 'switch' ? 'sw-' : 'env-'
  if (!roles.includes(kind) || !validId(id) || typeof create !== 'boolean' ||
      (create && (!id.startsWith(prefix) || !uuid.test(id.slice(prefix.length))))) fail('设备连接标识无效')
  if (!clean(name)) fail('请填写设备连接名称')
  if (!clean(endpoint?.ip) || /[\s/@?#\\]/.test(clean(endpoint.ip))) fail('请填写设备管理 IP 或主机名')
  if (endpoint.auth_kind !== undefined && !['password', 'key'].includes(endpoint.auth_kind)) fail('请选择密码或密钥登录')
  for (const field of ['password_encrypted', 'passphrase_encrypted', 'legacy_alias', 'environment_id']) {
    if (Object.hasOwn(endpoint, field)) fail('连接草稿不能指定已保存的密文或别名')
  }
}

// Only the selected role may change. A paired record keeps its peer and
// settings; an address change must not grant access to the old test resources.
async function stage(draft, old, store) {
  const { kind, id, endpoint, create } = draft
  const previous = old?.[kind]
  if (create ? old : !previous?.ip || previous.legacy_alias || (old.updated_at || '') !== (draft.updated_at || '')) conflict()
  const sameDevice = previous && previous.ip === clean(endpoint.ip) && previous.port === Number(endpoint.port || 22)
  const sameLogin = sameDevice && previous.username === clean(endpoint.username)
  const { ip, port, username, auth_kind, key_path, password, passphrase, keep_password, keep_passphrase } = endpoint
  const input = { ip, port, username, auth_kind, key_path, password, passphrase,
    keep_password: !!sameLogin && keep_password !== false, keep_passphrase: !!sameLogin && keep_passphrase !== false }
  if (kind !== 'switch') {
    for (const key of ['device_series', 'default_workdir', 'default_process', 'default_log_paths', 'probe_tools',
      'protected', 'test_resources']) {
      if (endpoint[key] !== undefined && (!old || sameDevice)) input[key] = endpoint[key]
    }
  }
  // A legacy plaintext record can still be opened without migrating it during preview.
  if (!password && input.keep_password && previous.password) input.password = previous.password
  if (!passphrase && input.keep_passphrase && previous.key_path === clean(key_path) && previous.passphrase) {
    input.passphrase = previous.passphrase
  }
  let target
  try {
    target = await normalizeEndpointForStorage(input, kind, { preview: true, existing: sameDevice ? previous : null })
  } catch {
    fail('请检查 SSH 端口、用户名和认证信息，变更登录目标后请重新填写凭据')
  }
  const record = { ...old, id, name: clean(draft.name), [kind]: target, updated_at: nextConnectionVersion(old?.updated_at) }
  if (kind === 'switch') return record
  if (old && !sameDevice) {
    delete record.service_topology
    delete record.stimulus_playbook
    if (kind === 'array') delete record.firmware_version
  }
  if (kind === 'array' && draft.firmware_version !== undefined) record.firmware_version = clean(draft.firmware_version)
  return normalizeEnvironment(record, { preview: true })
}

async function resolved(endpoint, store) {
  if (!endpoint) return null
  const { passphrase_encrypted, password_encrypted, ...value } = await resolveEndpointSecret(endpoint, store)
  return value
}

function index(records) {
  const result = new Map(records.map(row => [row.id, row]))
  if (result.size !== records.length) conflict()
  return result
}

async function overlay(store, drafts, isSwitch) {
  const before = index(await store.readRaw({ preview: true }))
  const records = new Map(before)
  const changed = new Set()
  for (const draft of drafts) {
    const { id, kind } = draft
    if (changed.has(id + '/' + kind)) fail('请勿重复提交同一设备连接')
    const old = before.get(id)
    const next = await stage(draft, old, store)
    if (records.get(id) !== old) {
      if (!old || draft.create) conflict()
      // Both sides of an existing pair can be supplied in one request.
      const other = kind === 'host' ? 'array' : 'host'
      const previous = records.get(id)
      if (previous.name !== next.name) fail('同一连接的两端名称不一致')
      next[other] = previous[other]
      if (kind === 'host') next.firmware_version = previous.firmware_version
      if (!previous.service_topology) delete next.service_topology
      if (!previous.stimulus_playbook) delete next.stimulus_playbook
    }
    records.set(id, next)
    changed.add(id + '/' + kind)
  }
  const redact = isSwitch ? redactSwitchProfile : redactEnvironment
  // Replacing either address breaks the old pair. In particular, host
  // disks were approved for the original array, even if the host stayed.
  if (!isSwitch) for (const id of new Set(drafts.map(d => d.id))) {
    const prior = before.get(id)
    const next = records.get(id)
    if (!prior?.host || !prior.array || !['host', 'array'].some(role =>
      prior[role].ip !== next[role].ip || prior[role].port !== next[role].port)) continue
    for (const role of ['host', 'array']) {
      const { test_resources, ...endpoint } = next[role]
      next[role] = { ...endpoint, protected: { ...endpoint.protected, strict_isolation: true } }
    }
  }
  const view = {
    async list() { return [...records.values()].map(redact) },
    async get(id) {
      const row = records.get(id)
      if (!row) return
      return isSwitch ? { id, name: row.name, switch: await resolved(row.switch, store) } : redact(row)
    },
    async getResolved(id) {
      const row = records.get(id)
      if (!row || isSwitch) return
      return { ...row, host: await resolved(row.host, store), array: await resolved(row.array, store) }
    },
  }
  async function prepareWrite() {
    const current = index(await store.readRaw({ preview: true }))
    for (const { id } of drafts) {
      if (!isDeepStrictEqual(current.get(id), before.get(id))) conflict()
    }
    for (const { id } of drafts) current.set(id, records.get(id))
    const encrypted = []
    // Serial encryption also keeps local-key creation single-writer.
    for (const row of current.values()) {
      if (isSwitch) encrypted.push({ ...row, switch: await normalizeEndpointForStorage(row.switch, 'switch', store) })
      else encrypted.push(await normalizeEnvironment(row, store))
    }
    const backup = await readFile(store.file).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    return {
      write: () => store.write(encrypted),
      restore: () => backup === null ? unlink(store.file) : writeConnectionFile(store.file, backup),
    }
  }
  return { view, before, records, prepareWrite, store }
}

async function publish(changes, save) {
  const undo = []
  try {
    for (const change of changes) {
      await change.write()
      undo.push(change.restore)
    }
    return await save()
  } catch (error) {
    const result = await Promise.allSettled(undo.map(restore => restore()))
    if (result.some(r => r.status === 'rejected')) fail('设备保存失败，连接恢复未完成，请检查本地文件及权限', 500)
    throw error
  }
}

export async function prepareDeviceConnections({ connectionDrafts = [], environments, profiles, ssh, liveVerification }) {
  if (!Array.isArray(connectionDrafts)) fail('设备连接草稿格式有误')
  const drafts = structuredClone(connectionDrafts)
  for (const draft of drafts) validateDraft(draft)
  const regular = drafts.filter(d => d.kind !== 'switch')
  const switches = drafts.filter(d => d.kind === 'switch')
  const env = regular.length ? await overlay(environments, regular, false) : null
  const sw = switches.length ? await overlay(profiles, switches, true) : null
  const changes = [env, sw].filter(Boolean)
  const group = kind => kind === 'switch' ? sw : env
  const store = kind => kind === 'switch' ? profiles : environments
  const view = env?.view || environments
  const runtime = {
    async resolve(alias) {
      const match = /^pangea-environment\/([^/]+)\/(host|array)$/.exec(alias)
      const row = match && env?.records.get(match[1])
      if (!row) return ssh.resolve(alias)
      const endpoint = row[match[2]]
      if (!endpoint?.ip || endpoint.legacy_alias) conflict()
      return endpointHost(await resolved(endpoint, environments))
    },
    createSession(...args) { return ssh.createSession(...args) },
    async exec(alias, command, timeout, options = {}) {
      if (!options.session && !options.host && env) options = { ...options, host: await runtime.resolve(alias) }
      return ssh.exec(alias, command, timeout, options)
    },
  }
  async function locked(targets, activity, action) {
    const owner = Symbol(activity)
    const keys = []
    try {
      for (const { id } of targets) if (liveVerification?.getEnvironmentLock?.(id)) fail('设备连接正在使用，请稍后重试', 409)
      for (const { id, kind, ip } of targets) {
        const role = kind === 'switch' ? 'host' : kind
        const locks = liveVerification?.acquireLocks?.({ id, [role]: { ip } }, owner, activity)
        if (locks) keys.push(...locks)
      }
      return await action()
    } finally {
      liveVerification?.releaseLocks?.(keys, owner)
    }
  }
  async function test(kind, id, signal) {
    if (!roles.includes(kind) || !validId(id)) fail('请选择设备连接')
    const source = store(kind)
    const record = group(kind)?.records.get(id) || (await source.readRaw({ preview: true })).find(r => r.id === id)
    const endpoint = record?.[kind]
    if (!endpoint?.ip || endpoint.legacy_alias) conflict()
    return locked([{ id, kind, ip: endpoint.ip }], '设备 SSH 连接测试', async () => {
      try {
        signal?.throwIfAborted()
        const result = await ssh.test(await resolved(endpoint, source), signal)
        signal?.throwIfAborted()
        if (result?.connected !== true) fail('SSH 连接失败', 502)
        return { connected: true }
      } catch (error) {
        if (error.code === 'LOCAL_SSH_KEY_UNREADABLE') throw error
        fail('SSH 连接失败，请检查管理网络与登录凭据', error.statusCode === 504 ? 504 : 502)
      }
    })
  }
  async function commit(save) {
    if (!drafts.length) return save()
    const targets = drafts.flatMap(({ kind, id }) => {
      const { before, records } = group(kind)
      return [before.get(id), records.get(id)].filter(Boolean).map(row => ({ id, kind, ip: row[kind].ip }))
    })
    return locked(targets, '设备连接保存', () => withConnectionWrite(changes[0].store.keyDir, async () => {
      const writes = []
      for (const change of changes) writes.push(await change.prepareWrite())
      return publish(writes, save)
    }))
  }
  return { environments: view, profiles: sw?.view || profiles, ssh: runtime, test, commit }
}
