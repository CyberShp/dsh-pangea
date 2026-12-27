import { crc32, inflateRawSync } from 'node:zlib'

const MiB = 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const invalid = () => { throw new Error('XLSX 压缩包不完整、目录冲突或校验失败') }

// Never extract a part to disk. OPC names are archive identifiers, not host paths.
export function partName(value) {
  if (!value || /[\\:%?#\x00-\x1f\x7f]/.test(value) ||
    value.split('/').some(p => !p || p === '.' || p === '..' || p.trim() !== p)) {
    throw new Error('XLSX 包含不安全的文件路径或外部链接')
  }
  return value
}

function extras(zip, start, size) {
  const end = start + size
  while (start < end) {
    if (start + 4 > end) invalid()
    const type = zip.readUInt16LE(start)
    if (type === 1 || type === 0x7075) throw new Error('XLSX 不支持 ZIP64 或替代文件名')
    start += 4 + zip.readUInt16LE(start + 2)
  }
  if (start !== end) invalid()
}

// Only ordinary single-disk ZIP archives are accepted. Check the central and
// local records together before inflating anything, including data descriptors.
export function workbookParts(bytes) {
  if (!(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer) || bytes.byteLength < 22) invalid()
  if (bytes.byteLength > 8 * MiB) throw new Error('XLSX 文件超过 8 MiB')
  const zip = Buffer.from(bytes)
  const u16 = i => zip.readUInt16LE(i)
  const u32 = i => zip.readUInt32LE(i)
  let end = zip.length - 22
  const lower = Math.max(0, end - 65535)
  while (end >= lower && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== zip.length)) end--
  if (end < lower || u32(end + 4) !== 0 || u16(end + 8) !== u16(end + 10)) invalid()
  const count = u16(end + 10)
  const start = u32(end + 16)
  if (!count || count > 512 || start + u32(end + 12) !== end) invalid()
  const entries = []
  const names = new Set()
  let pos = start, total = 0
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50 || u16(pos + 34)) invalid()
    const flags = u16(pos + 8), method = u16(pos + 10)
    const crc = u32(pos + 16), length = u32(pos + 20), size = u32(pos + 24)
    const nameSize = u16(pos + 28), extra = u16(pos + 30)
    const next = pos + 46 + nameSize + extra + u16(pos + 32)
    if (next > end || !nameSize || nameSize > 1024) invalid()
    if (flags & ~0x80e || ![0, 8].includes(method) || (u32(pos + 38) >>> 28) === 10) {
      throw new Error('XLSX 不支持加密、符号链接或此压缩方式')
    }
    total += size
    if (total > 32 * MiB || (size > MiB && size > 500 * length)) throw new Error('XLSX 解压大小或压缩比例超限')
    const rawName = zip.subarray(pos + 46, pos + 46 + nameSize)
    const name = decoder.decode(rawName)
    const dir = name.endsWith('/')
    const key = partName(dir ? name.slice(0, -1) : name).normalize('NFC').toLowerCase()
    if (names.has(key)) throw new Error('XLSX 压缩包存在重复文件名')
    names.add(key)
    extras(zip, pos + 46 + nameSize, extra)
    const local = u32(pos + 42)
    if (local + 30 > start || u32(local) !== 0x04034b50 || u16(local + 6) !== flags ||
      u16(local + 8) !== method || u16(local + 26) !== nameSize) invalid()
    const localExtra = u16(local + 28)
    const offset = local + 30 + nameSize + localExtra
    let stop = offset + length
    if (stop > start || !rawName.equals(zip.subarray(local + 30, local + 30 + nameSize))) invalid()
    extras(zip, local + 30 + nameSize, localExtra)
    const matches = p => u32(p) === crc && u32(p + 4) === length && u32(p + 8) === size
    if (flags & 8) {
      if (stop + 12 > start) invalid()
      if (u32(stop) === 0x08074b50) stop += 4
      if (stop + 12 > start || !matches(stop)) invalid()
      stop += 12
    } else if (!matches(local + 14)) invalid()
    if (dir && size) invalid()
    entries.push({ name, local, offset, length, size, crc, method, stop, dir })
    pos = next
  }
  if (pos !== end) invalid()
  entries.sort((a, b) => a.local - b.local)
  const files = new Map()
  let previous = 0
  for (const entry of entries) {
    const { name, local, offset, length, size, crc, method, stop, dir } = entry
    if (local !== previous) invalid()
    previous = stop
    let content = zip.subarray(offset, offset + length)
    if (method === 8) {
      let result
      try {
        result = inflateRawSync(content, { maxOutputLength: Math.max(size, 1), info: true })
      } catch { throw new Error('XLSX 数据解压失败或超过声明长度') }
      if (result.engine.bytesWritten !== length) invalid()
      content = result.buffer
    }
    if (content.length !== size || crc32(content) !== crc) invalid()
    if (!dir) files.set(name, content)
  }
  if (previous !== start) invalid()
  return files
}
