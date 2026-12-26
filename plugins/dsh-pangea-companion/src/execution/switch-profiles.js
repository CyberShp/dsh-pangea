import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { environmentStorePath, normalizeEndpointForStorage, redactEndpoint, resolveEndpointSecret } from './environment.js'

const writes = new Set()
const clean = value => typeof value === 'string' ? value.trim() : ''
const redact = ({ id, name, switch: endpoint }) => ({ id, name, switch: redactEndpoint(endpoint) })

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}

function editId(value) {
  const id = clean(value)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) fail('请选择已保存的交换机连接')
  return id
}

async function checkBinding(id, topology) {
  if (!topology) return
  const { devices } = await topology.read()
  const bound = devices.find(d => d.kind === 'switch' && d.switchDiscovery?.profile?.id === id)
  if (bound) fail('交换机「' + bound.name + '」正在使用该连接，请先改绑或转为手动端口并保存设备', 409)
}

// A switch login is used only by the inventory collector. It is never a host
// or array endpoint in the verification picker, environment aliases or MCP.
export class SwitchProfileStore {
  constructor({ keyDir = path.dirname(environmentStorePath()), platform = process.platform } = {}) {
    this.keyDir = path.resolve(keyDir)
    this.platform = platform
    this.file = path.join(this.keyDir, 'switch-profiles.json')
  }

  async readRaw() {
    let text
    try {
      text = await readFile(this.file, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
    try {
      const data = JSON.parse(text)
      if (data?.version !== 1 || !Array.isArray(data.profiles) ||
          data.profiles.some(p => !p?.id || !p.name || !p.switch?.ip)) throw new Error()
      return data.profiles
    } catch {
      fail('交换机连接文件格式有误，请检查 switch-profiles.json', 500)
    }
  }

  async list() {
    return (await this.readRaw()).map(redact)
  }

  async get(id) {
    const item = (await this.readRaw()).find(p => p.id === id)
    if (!item) return undefined
    const endpoint = await resolveEndpointSecret(item.switch, this)
    const { passphrase_encrypted: _drop, ...resolved } = endpoint
    return { id: item.id, name: item.name, switch: resolved }
  }

  async save(input, topology) {
    const name = clean(input.name)
    if (!name) fail('请填写交换机连接名称')
    const { ip, port, username, auth_kind, key_path, passphrase, password, keep_password, keep_passphrase } = input.switch || {}
    if (!clean(ip) || /[\s/@?#\\]/.test(clean(ip))) fail('请填写交换机管理 IP 或主机名')
    if (auth_kind !== undefined && !['password', 'key'].includes(auth_kind)) fail('请选择密码或密钥登录')
    const id = input.id === undefined || input.id === '' ? '' : editId(input.id)
    return this.update(async records => {
      const existing = id && records.find(p => p.id === id)
      if (id && !existing) fail('交换机连接已删除，请刷新后重试', 409)
      if (existing && existing.switch.ip !== clean(ip)) await checkBinding(id, topology)
      const endpoint = await normalizeEndpointForStorage({
        ip, port, username, auth_kind, key_path, passphrase, password, keep_password, keep_passphrase,
      }, '交换机', { existing: existing?.switch, keyDir: this.keyDir, platform: this.platform })
      const item = { id: id || 'sw-' + randomUUID(), name, switch: endpoint }
      if (existing) records[records.indexOf(existing)] = item
      else records.push(item)
      return redact(item)
    })
  }

  async remove(value, topology) {
    const id = editId(value)
    return this.update(async records => {
      const index = records.findIndex(p => p.id === id)
      if (index < 0) fail('交换机连接已删除，请刷新后重试', 409)
      await checkBinding(id, topology)
      records.splice(index, 1)
      return true
    })
  }

  async update(change) {
    if (writes.has(this.file)) fail('交换机连接正在保存，请稍后重试', 409)
    const temp = this.file + '.' + randomUUID() + '.tmp'
    writes.add(this.file)
    try {
      const profiles = await this.readRaw()
      const result = await change(profiles)
      await mkdir(this.keyDir, { recursive: true })
      await writeFile(temp, JSON.stringify({ version: 1, profiles }, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
      await rename(temp, this.file)
      return result
    } catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    } finally {
      writes.delete(this.file)
    }
  }
}
