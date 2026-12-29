import { createHash, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { writeTaskStoreFile } from './task-store.js'
import { completeBuildPackage, previewPackage, sameBuildPackage } from './live-build-package.js'
import { verificationSource } from './single-verification.js'
import { mapRecords } from './workspace-summaries.js'

const reject = message => { throw Object.assign(new Error(message), { statusCode: 409 }) }
const identity = ({ build_id, request_id, job_id, package_id, package_sha256 }) =>
  ({ build_id, request_id, job_id, package_id, package_sha256 })

// A saved network or a temporary combination can select different machines
// under the same environment ID. Keep receipts scoped to the actual endpoints.
function target(env) {
  const selection = env.device_selection || env.network
  const data = [env.id, ...['host', 'array'].map(role => [
    env[role]?.ip || env[role + '_ip'] || '', selection?.[role]?.device_id, selection?.[role]?.profile_id,
  ])]
  return {
    environment_id: env.id, environment_name: env.name,
    target_key: createHash('sha256').update(JSON.stringify(data)).digest('hex'),
  }
}

export async function withBurnPackage(service, fi, root, input, consume) {
  if (!service.withVerifiedBuildPackage) reject('宿主未接入烧包前复核。')
  if (!input.fault_injection_build_id || Boolean(input.run_id) !== Boolean(input.fault_injection_task_id))
    reject('请指定已推送的打桩任务或融合出包。')
  const read = async () => {
    const source = await previewPackage(fi, root, input, verificationSource)
    if (!sameBuildPackage(source, input.build_package)) reject('构建任务与所选包的登记不一致，请刷新后再复核。')
    const env = await service.resolveEnvironment(input)
    if (!env || env.id !== input.environment_id) reject('请选择已保存的真机环境。')
    return { source, env, selected: target(env) }
  }
  const { source, env, selected } = await read()
  const owner = randomUUID()
  const locks = service.acquireLocks(env, owner, '烧包前复核')
  try {
    const { build_id, request_id, job_id, package_id, package_sha256 } = source
    return await service.withVerifiedBuildPackage(root, {
      build_id, auto_request_id: request_id, auto_job_id: job_id, package_id, package_sha256,
    }, async file => {
      // Large packages take time to hash. Recheck the authoritative task and
      // environment before giving the consumer access to the locked reader.
      const current = await read()
      service.shutdown.signal.throwIfAborted()
      if (!sameBuildPackage(source, file) || current.selected.target_key !== selected.target_key)
        reject('复核期间构建包或目标设备发生变化，请重新选择。')
      return consume(file, selected)
    })
  } finally { service.releaseLocks(locks, owner) }
}

export async function manualBurn(service, fi, root, input, directory) {
  const register = input.action === 'register-deployment'
  if (register && input.confirmed !== true) reject('请确认该包已部署至所选环境。')
  return service.withBurnPackage(root, fi, input, async (file, selected) => {
    const receipt = { ...identity(file), ...selected, at: new Date().toISOString() }
    if (!register) return { checked: receipt }
    if (input.target_key !== selected.target_key) reject('复核后目标环境有变化，请重新复核。')
    const deployment = { ...receipt, source: 'manual' }
    // Persist independently of local downloads and verification tasks. Never
    // infer deployment from presence, a preflight check or a worker exit code.
    await writeTaskStoreFile(join(directory, randomUUID() + '.json'), JSON.stringify(deployment))
    service.packageCache.delete(root)
    return { deployment }
  })
}

export function packageVerification(task) {
  const source = task.build_package
  if (task.mode !== 'fault_injection' || task.status !== 'confirmed' || !task.confirmed_at || !task.created_at ||
      !completeBuildPackage(source) || task.fault_injection_build_id !== source.build_id ||
      !task.environment?.id || !task.confirmed_verdicts?.length) return null
  const excluded = new Set(task.confirmed_verdicts.filter(v => v.verdict === 'excluded').map(v => v.target_key))
  const passed = Boolean(task.preflight?.ok && task.cleanup?.status === 'ok' && !task.cleanup.post_check?.pid_changed &&
    task.cleanup.post_check?.process_alive !== false && task.cleanup.network_check?.status !== 'changed' &&
    excluded.size === task.confirmed_verdicts.length && task.targets?.length === excluded.size &&
    task.targets.every(t => excluded.has(t.target_key)))
  return { ...identity(source), ...target(task.environment), id: task.id, at: task.confirmed_at,
    started_at: task.created_at, passed, target_count: task.targets?.length || 0 }
}

export async function packageProgress(service, root, directory) {
  const rows = new Map()
  function add(kind, event) {
    if (typeof event?.at !== 'string' || typeof event.target_key !== 'string' ||
        typeof event.environment_id !== 'string' || !completeBuildPackage(event)) return
    let row = rows.get(event.request_id)
    if (!row) {
      row = { ...identity(event), environments: [] }
      rows.set(event.request_id, row)
    }
    if (!sameBuildPackage(row, event)) return
    let scope = row.environments.find(item => item.target_key === event.target_key)
    if (!scope) {
      scope = { environment_id: event.environment_id, target_key: event.target_key }
      row.environments.push(scope)
    }
    const time = kind === 'verification' ? 'started_at' : 'at'
    if (!scope[kind] || scope[kind][time] < event[time]) scope[kind] = event
  }
  const files = await readdir(directory).catch(e => { if (e.code !== 'ENOENT') throw e; return [] })
  await mapRecords(files.filter(name => /^[a-f0-9-]{36}\.json$/.test(name)), async name => {
    const file = join(directory, name)
    const record = await service.summaries.read(file, async () => JSON.parse(await readFile(file, 'utf8'))).catch(() => null)
    if (record?.source === 'manual') add('deployment', record)
  })
  for (const row of await service.listSummaries(root, { passive: true })) add('verification', row.package_verification)
  for (const row of rows.values()) {
    // Never combine one machine's deployment with another machine's test,
    // or attribute a previous test to a newer deployment.
    for (const item of row.environments) {
      if (item.verification?.started_at < item.deployment?.at) delete item.verification
    }
    const latest = row.environments.sort((a, b) =>
      (b.deployment?.at || '').localeCompare(a.deployment?.at || '') ||
      (b.verification?.at || '').localeCompare(a.verification?.at || ''))[0]
    row.deployment = latest.deployment
    row.verification = latest.verification
  }
  return rows
}
