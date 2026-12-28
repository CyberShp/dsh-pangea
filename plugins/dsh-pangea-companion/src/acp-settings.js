import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'

import { validateAcpRuntimeConfig } from './workbench-api.js'

export const ACP_RUNTIME_CONFIG_ENV = 'PANGEA_ACP_RUNTIME_CONFIG'
const saveQueues = new Map()

function settingsPath() {
  const root = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
    ? path.resolve(process.env.DSH_HOME)
    : path.join(homedir(), '.dsh')
  return path.join(root, 'dsh-pangea-companion', 'acp-runtime-v1.json')
}

export class AcpSettingsStore {
  constructor({ filePath = settingsPath() } = {}) {
    this.filePath = path.resolve(filePath)
  }

  async read() {
    try {
      const value = JSON.parse(await readFile(this.filePath, 'utf8'))
      return validateAcpRuntimeConfig(value)
    } catch (error) {
      if (error?.code === 'ENOENT') return { version: 1, providers: {} }
      throw error
    }
  }

  // A damaged envelope cannot authorise any command. A bad provider inside
  // a valid envelope must neither disable its peers nor fall back to PATH.
  // Keep ordinary read/save validation strict and never repair the disk here.
  async readForDiscovery(ids) {
    const value = JSON.parse(await readFile(this.filePath, 'utf8'))
    if (value?.version !== 1 || !value.providers || typeof value.providers !== 'object' || Array.isArray(value.providers)) {
      throw new Error('Invalid ACP settings envelope')
    }
    const providers = {}
    const invalid = new Set()
    for (const id of ids) {
      if (!Object.hasOwn(value.providers, id)) continue
      const entry = value.providers[id]
      try {
        if ((entry?.command !== undefined && (typeof entry.command !== 'string' || entry.command.includes('\0'))) ||
            (entry?.available !== undefined && typeof entry.available !== 'boolean')) throw new Error('Invalid ACP setting')
        const config = validateAcpRuntimeConfig({version:1, providers:{[id]:entry}})
        if (config.providers[id].args?.some(arg => arg.includes('\0'))) throw new Error('Invalid ACP argument')
        providers[id] = config.providers[id]
      } catch {
        invalid.add(id)
      }
    }
    return { providers, invalid }
  }

  loadIntoEnvironment() {
    const inherited = process.env[ACP_RUNTIME_CONFIG_ENV]
    if (typeof inherited === 'string' && inherited.trim()) {
      const value = validateAcpRuntimeConfig(JSON.parse(inherited))
      process.env[ACP_RUNTIME_CONFIG_ENV] = JSON.stringify(value)
      return value
    }
    try {
      const value = validateAcpRuntimeConfig(JSON.parse(readFileSync(this.filePath, 'utf8')))
      process.env[ACP_RUNTIME_CONFIG_ENV] = JSON.stringify(value)
      return value
    } catch (error) {
      if (error?.code === 'ENOENT') return { version: 1, providers: {} }
      throw error
    }
  }

  async save(value) {
    const validated = validateAcpRuntimeConfig(value)
    const previous = saveQueues.get(this.filePath) ?? Promise.resolve()
    const operation = previous.catch(() => {}).then(async () => {
      await mkdir(path.dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, `${JSON.stringify(validated, null, 2)}\n`, 'utf8')
        await rename(temporary, this.filePath)
        process.env[ACP_RUNTIME_CONFIG_ENV] = JSON.stringify(validated)
        return validated
      } catch (error) {
        try { await unlink(temporary) } catch {}
        throw error
      }
    })
    saveQueues.set(this.filePath, operation)
    try {
      return await operation
    } finally {
      if (saveQueues.get(this.filePath) === operation) saveQueues.delete(this.filePath)
    }
  }
}

export function createAcpSettingsStore(options) {
  return new AcpSettingsStore(options)
}
