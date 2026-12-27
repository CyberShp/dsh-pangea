import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'
import { decryptSecret, encryptSecret, isEncryptedSecret } from './credentials.js'
import { processPresence } from '../acp-recovery.js'

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const DEVICE_SERIES = new Set(['2288H', 'TaiShan', 'DP', 'OceanStor'])

// The original editors and the device editor share both the credential
// directory and the local encryption key. Hold the claim through rollback.
export async function withConnectionWrite(directory, action) {
  const claim = 'connections.' + process.pid + '.' + randomUUID() + '.writing'
  const file = path.join(directory, claim)
  await mkdir(directory, { recursive: true })
  await writeFile(file, '', { flag: 'wx', mode: 0o600 })
  try {
    for (const name of await readdir(directory)) {
      if (name === claim) continue
      const owner = /^connections\.(\d+)\.[a-f0-9-]{36}\.writing$/.exec(name)
      if (owner && processPresence(Number(owner[1])) !== 'absent') {
        throw Object.assign(new Error('设备连接正在保存，请稍后重试'), { statusCode: 409 })
      }
    }
    return await action()
  } finally {
    await unlink(file).catch(() => {})
  }
}

export async function writeConnectionFile(file, body) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, body, { flag: 'wx', mode: 0o600, flush: true })
    await rename(temporary, file)
  } catch (error) {
    if (error.code !== 'EEXIST') await unlink(temporary).catch(() => {})
    throw error
  }
}

export function nextConnectionVersion(previous) {
  return new Date(Math.max(Date.now(), (Date.parse(previous) || 0) + 1)).toISOString()
}

function dshHome() {
  return path.resolve(process.env.DSH_HOME || path.join(homedir(), '.dsh'))
}

export function environmentStorePath() {
  return path.join(dshHome(), 'dsh-pangea-companion', 'environments.json')
}

export function endpointAlias(id, kind) {
  return `pangea-environment/${id}/${kind}`
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function cleanStringList(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map(item => cleanText(item)).filter(Boolean))]
}

// Presentation metadata is optional and independent of the endpoint's role.
function deviceSeriesFields(value) {
  const series = cleanText(value)
  return DEVICE_SERIES.has(series) ? { device_series: series } : {}
}

function redactEndpoint(endpoint) {
  if (!endpoint) return null
  if (endpoint.legacy_alias) {
    return { ip: '', port: 22, username: '', auth_kind: 'password', has_password: false, legacy_alias: endpoint.legacy_alias }
  }
  const authKind = endpoint.auth_kind === 'key' ? 'key' : 'password'
  return {
    ip: endpoint.ip,
    ...deviceSeriesFields(endpoint.device_series),
    port: endpoint.port ?? 22,
    username: endpoint.username,
    auth_kind: authKind,
    has_password: Boolean(isEncryptedSecret(endpoint.password_encrypted) || endpoint.password),
    ...(authKind === 'key' ? {
      key_path: endpoint.key_path || '',
      has_passphrase: Boolean(isEncryptedSecret(endpoint.passphrase_encrypted) || endpoint.passphrase),
    } : {}),
    ...(endpoint.default_workdir ? { default_workdir: endpoint.default_workdir } : {}),
    ...(endpoint.default_process ? { default_process: endpoint.default_process } : {}),
    ...(Array.isArray(endpoint.default_log_paths) && endpoint.default_log_paths.length ? { default_log_paths: endpoint.default_log_paths } : {}),
    ...(Array.isArray(endpoint.probe_tools) && endpoint.probe_tools.length ? { probe_tools: [...endpoint.probe_tools] } : {}),
    ...(endpoint.protected && typeof endpoint.protected === 'object' ? { protected: structuredClone(endpoint.protected) } : {}),
    ...(endpoint.test_resources && typeof endpoint.test_resources === 'object' ? { test_resources: structuredClone(endpoint.test_resources) } : {}),
  }
}

export function redactEnvironment(record) {
  if (!record || typeof record !== 'object') return null
  if (record.host === undefined && record.array === undefined && typeof record.host_alias === 'string' && typeof record.array_alias === 'string') {
    return {
      id: record.id,
      name: record.name,
      ...(record.notes ? { notes: record.notes } : {}),
      ...(record.firmware_version ? { firmware_version: record.firmware_version } : {}),
      host_alias: record.host_alias,
      array_alias: record.array_alias,
      automation_id: record.automation_id ?? '',
      bindings: record.bindings ?? {},
    }
  }
  const host = redactEndpoint(record.host)
  const array = redactEndpoint(record.array)
  return {
    id: record.id,
    name: record.name,
    ...(record.notes ? { notes: record.notes } : {}),
    ...(record.firmware_version ? { firmware_version: record.firmware_version } : {}),
    ...(record.service_topology ? { service_topology: record.service_topology } : {}),
    ...(record.stimulus_playbook ? { stimulus_playbook: record.stimulus_playbook } : {}),
    host,
    array,
    host_alias: host?.legacy_alias ?? (host ? endpointAlias(record.id, 'host') : ''),
    array_alias: array?.legacy_alias ?? (array ? endpointAlias(record.id, 'array') : ''),
    ...(record.updated_at ? { updated_at: record.updated_at } : {}),
  }
}

async function normalizeEndpointForStorage(value, field, { existing = null, keyDir, platform, preview = false } = {}) {
  if (value === undefined || value === null || value === '') return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} 必须是对象`)
  const legacyAlias = cleanText(value.legacy_alias)
  if (legacyAlias) return { legacy_alias: legacyAlias }

  const ip = cleanText(value.ip)
  if (!ip) return null
  const username = cleanText(value.username)
  const port = value.port === undefined || value.port === '' ? 22 : Number(value.port)
  if (!username) throw new Error(`${field}.username 不能为空`)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${field}.port 必须在 1 到 65535 之间`)

  const authKind = value.auth_kind === 'key' ? 'key' : 'password'
  const rawProtected = value.protected === undefined
    ? (existing?.protected && typeof existing.protected === 'object' ? existing.protected : null)
    : (value.protected && typeof value.protected === 'object' && !Array.isArray(value.protected) ? value.protected : null)
  const rawTest = value.test_resources === undefined
    ? (existing?.test_resources && typeof existing.test_resources === 'object' ? existing.test_resources : null)
    : (value.test_resources && typeof value.test_resources === 'object' && !Array.isArray(value.test_resources) ? value.test_resources : null)
  const resolvedWorkdir = field === 'host'
    ? (value.default_workdir === undefined ? cleanText(existing?.default_workdir) : cleanText(value.default_workdir))
    : ''
  const resolvedProcess = field === 'array'
    ? (value.default_process === undefined ? cleanText(existing?.default_process) : cleanText(value.default_process))
    : ''
  const resolvedLogPaths = field === 'array'
    ? (value.default_log_paths === undefined ? cleanStringList(existing?.default_log_paths) : cleanStringList(value.default_log_paths))
    : []
  const resolvedProbeTools = (value.probe_tools === undefined ? cleanStringList(existing?.probe_tools) : cleanStringList(value.probe_tools))
    .filter(t => /^[A-Za-z0-9._-]+$/.test(t))
  const portSlots = rawTest ? cleanStringList(rawTest.port_slots) : []
  const extra = {
    ...deviceSeriesFields(value.device_series === undefined && existing?.ip === ip ? existing.device_series : value.device_series),
    ...(field === 'host' && resolvedWorkdir ? { default_workdir: resolvedWorkdir } : {}),
    ...(field === 'array' && resolvedProcess ? { default_process: resolvedProcess } : {}),
    ...(field === 'array' && resolvedLogPaths.length ? { default_log_paths: resolvedLogPaths } : {}),
    ...(resolvedProbeTools.length ? { probe_tools: resolvedProbeTools } : {}),
    ...(rawProtected ? {
      protected: {
        mgmt_ips: cleanStringList(rawProtected.mgmt_ips),
        mgmt_nics: cleanStringList(rawProtected.mgmt_nics),
        boot_disks: cleanStringList(rawProtected.boot_disks),
        ...(rawProtected.strict_isolation === true ? { strict_isolation: true } : {}),
      },
    } : {}),
    ...(rawTest ? {
      test_resources: {
        data_nics: cleanStringList(rawTest.data_nics),
        data_ips: cleanStringList(rawTest.data_ips),
        ...(portSlots.length ? { port_slots: portSlots } : {}),
        block_devices: cleanStringList(rawTest.block_devices),
        processes: cleanStringList(rawTest.processes),
        paths: cleanStringList(rawTest.paths),
        allow_reboot: rawTest.allow_reboot === true,
      },
    } : {}),
  }

  if (authKind === 'key') {
    const keyPath = cleanText(value.key_path)
    if (!keyPath) throw new Error(`${field}.key_path 不能为空`)
    let passphraseEncrypted = null
    if (isEncryptedSecret(value.passphrase_encrypted)) {
      passphraseEncrypted = value.passphrase_encrypted
    } else if (typeof value.passphrase === 'string' && value.passphrase.length > 0) {
      if (preview) return { ip, port, username, auth_kind: 'key', key_path: keyPath, passphrase: value.passphrase, ...extra }
      passphraseEncrypted = await encryptSecret(value.passphrase, { keyDir, platform })
    } else if (value.keep_passphrase !== false && existing?.auth_kind === 'key' && existing?.key_path === keyPath && isEncryptedSecret(existing?.passphrase_encrypted)) {
      passphraseEncrypted = existing.passphrase_encrypted
    }
    return {
      ip, port, username, auth_kind: 'key', key_path: keyPath,
      ...(passphraseEncrypted ? { passphrase_encrypted: passphraseEncrypted } : {}),
      ...extra,
    }
  }

  let passwordEncrypted = null
  if (isEncryptedSecret(value.password_encrypted)) {
    passwordEncrypted = value.password_encrypted
  } else if (typeof value.password === 'string' && value.password.length > 0) {
    if (preview) return { ip, port, username, auth_kind: 'password', password: value.password, ...extra }
    passwordEncrypted = await encryptSecret(value.password, { keyDir, platform })
  } else if (value.keep_password !== false && existing && existing.ip === ip && existing.username === username && isEncryptedSecret(existing.password_encrypted)) {
    passwordEncrypted = existing.password_encrypted
  }
  if (!passwordEncrypted) throw new Error(`${field}.password 不能为空`)
  return { ip, port, username, auth_kind: 'password', password_encrypted: passwordEncrypted, ...extra }
}

async function normalizeRecordForStorage(profile, { existing = null, keyDir, platform, preview = false } = {}) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error('environment 必须是对象')
  const id = cleanText(profile.id)
  const name = cleanText(profile.name)
  if (!id) throw new Error('id 不能为空')
  if (!name) throw new Error('环境名称不能为空')
  if (!ID.test(id)) throw new Error('id 只能包含字母、数字、点、连字符或下划线')
  const notes = profile.notes === undefined ? cleanText(existing?.notes) : cleanText(profile.notes)
  const firmwareVersion = cleanText(profile.firmware_version === undefined ? existing?.firmware_version : profile.firmware_version)
  const serviceTopology = profile.service_topology === undefined ? cleanText(existing?.service_topology) : cleanText(profile.service_topology)
  const stimulusPlaybook = profile.stimulus_playbook === undefined ? cleanText(existing?.stimulus_playbook) : cleanText(profile.stimulus_playbook)

  const legacy = profile.host === undefined && profile.array === undefined
    && typeof profile.host_alias === 'string' && typeof profile.array_alias === 'string'
    && typeof profile.automation_id === 'string'
  if (legacy) {
    const bindings = profile.bindings ?? {}
    if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw new Error('bindings 必须是对象')
    if (Object.values(bindings).some(value => typeof value !== 'string')) throw new Error('binding 值必须是字符串')
    return {
      id, name, ...(notes ? { notes } : {}),
      ...(firmwareVersion ? { firmware_version: firmwareVersion } : {}),
      host_alias: profile.host_alias.trim(),
      array_alias: profile.array_alias.trim(),
      automation_id: profile.automation_id.trim(),
      bindings: Object.fromEntries(Object.entries(bindings).map(([key, value]) => [key.trim(), value])),
    }
  }

  const legacyHost = cleanText(profile.host_alias) ? { legacy_alias: cleanText(profile.host_alias) } : null
  const legacyArray = cleanText(profile.array_alias) ? { legacy_alias: cleanText(profile.array_alias) } : null
  const host = await normalizeEndpointForStorage(profile.host ?? legacyHost, 'host', { existing: existing?.host, keyDir, platform, preview })
  const array = await normalizeEndpointForStorage(profile.array ?? legacyArray, 'array', { existing: existing?.array, keyDir, platform, preview })
  if (!host && !array) throw new Error('请至少配置测试主机或存储阵列连接')

  return {
    id,
    name,
    ...(notes ? { notes } : {}),
    ...(firmwareVersion ? { firmware_version: firmwareVersion } : {}),
    ...(serviceTopology ? { service_topology: serviceTopology } : {}),
    ...(stimulusPlaybook ? { stimulus_playbook: stimulusPlaybook } : {}),
    host,
    array,
    host_alias: host?.legacy_alias ?? (host ? endpointAlias(id, 'host') : ''),
    array_alias: array?.legacy_alias ?? (array ? endpointAlias(id, 'array') : ''),
    ...(profile.updated_at && { updated_at: profile.updated_at }),
  }
}

async function resolveEndpointSecret(endpoint, { keyDir, platform }) {
  if (!endpoint) return null
  if (endpoint.legacy_alias) return { legacy_alias: endpoint.legacy_alias }
  const authKind = endpoint.auth_kind === 'key' ? 'key' : 'password'
  if (authKind === 'key') {
    const passphrase = isEncryptedSecret(endpoint.passphrase_encrypted)
      ? await decryptSecret(endpoint.passphrase_encrypted, { keyDir, platform })
      : ''
    return { ...endpoint, auth_kind: 'key', ...(passphrase ? { passphrase } : {}) }
  }
  const password = isEncryptedSecret(endpoint.password_encrypted)
    ? await decryptSecret(endpoint.password_encrypted, { keyDir, platform })
    : (typeof endpoint.password === 'string' ? endpoint.password : '')
  const { password_encrypted: _drop, ...rest } = endpoint
  return { ...rest, auth_kind: 'password', password }
}

export class EnvironmentStore {
  constructor(file = environmentStorePath(), { platform = process.platform } = {}) {
    this.file = path.resolve(file)
    this.keyDir = path.dirname(this.file)
    this.platform = platform
  }

  async readRaw({ preview = false, writing = false } = {}) {
    try {
      const payload = JSON.parse(await readFile(this.file, 'utf8'))
      if (![1, 2, 3].includes(payload?.version) || !Array.isArray(payload.environments)) {
        throw new Error('environment store format is invalid')
      }
      const needsMigration = payload.version < 3 || payload.environments.some(env =>
        (env?.host && typeof env.host.password === 'string' && env.host.password.length > 0)
        || (env?.array && typeof env.array.password === 'string' && env.array.password.length > 0))
      if (needsMigration && !preview && !writing) {
        return withConnectionWrite(this.keyDir, () => this.readRaw({ writing: true }))
      }
      const normalized = []
      for (const item of payload.environments) {
        normalized.push(await normalizeRecordForStorage(item, { keyDir: this.keyDir, platform: this.platform, preview }))
      }
      if (needsMigration && !preview) await this.write(normalized)
      return normalized
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
  }

  async list() {
    return (await this.readRaw()).map(redactEnvironment)
  }

  async get(id) {
    const item = (await this.readRaw()).find(entry => entry.id === id)
    return item ? redactEnvironment(item) : undefined
  }

  async getResolved(id) {
    const item = (await this.readRaw()).find(entry => entry.id === id)
    if (!item) return undefined
    if (item.host === undefined && item.array === undefined) return item
    return {
      ...item,
      host: await resolveEndpointSecret(item.host, { keyDir: this.keyDir, platform: this.platform }),
      array: await resolveEndpointSecret(item.array, { keyDir: this.keyDir, platform: this.platform }),
    }
  }

  async save(profile) {
    return withConnectionWrite(this.keyDir, async () => {
      const environments = await this.readRaw({ writing: true })
      const id = cleanText(profile?.id) || `env-${randomUUID()}`
      const existing = environments.find(item => item.id === id) ?? null
      const value = await normalizeRecordForStorage(
        { ...profile, id, updated_at: nextConnectionVersion(existing?.updated_at) },
        { existing, keyDir: this.keyDir, platform: this.platform },
      )
      if (existing) environments[environments.indexOf(existing)] = value
      else environments.push(value)
      await this.write(environments)
      return redactEnvironment(value)
    })
  }

  async remove(id) {
    return withConnectionWrite(this.keyDir, async () => {
      const environments = await this.readRaw({ writing: true })
      const next = environments.filter(item => item.id !== id)
      if (next.length === environments.length) return false
      await this.write(next)
      return true
    })
  }

  async write(environments) {
    await writeConnectionFile(this.file, JSON.stringify({ version: 3, environments }, null, 2) + '\n')
  }
}

export { normalizeRecordForStorage as normalizeEnvironment, normalizeEndpointForStorage, redactEndpoint, resolveEndpointSecret }
