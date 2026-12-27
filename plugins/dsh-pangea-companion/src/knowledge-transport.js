// Cache the public directory bytes only. Member identity, role and team settings
// are checked on every request and stay outside the shared representation.
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {promisify} from 'node:util'
import {gzip, gzipSync, gunzip} from 'node:zlib'

const zip = promisify(gzip)
const unzip = promisify(gunzip)
const suffix = Buffer.from('}}')
const packedSuffix = gzipSync(suffix)
const chunkSize = 64 * 1024

function *chunks(parts) {
  for (const part of parts) {
    for (let offset = 0; offset < part.length; offset += chunkSize)
      yield part.subarray(offset, offset + chunkSize)
  }
}

export function directoryTransport() {
  let latest
  return async function transmit(res, recipient, view, acceptsGzip, limit) {
    if (res.destroyed || res.headersSent) return true
    // Only serve complete views here. No private inbox or per-user cache data.
    if (!view.index || view.delta) return false
    if (latest?.stamp !== view.stamp) {
      latest = { stamp: view.stamp, data: Buffer.from(JSON.stringify(view.index)) }
    }
    // A publication during compression must not switch generations mid-response.
    const frozen = latest
    const {index, ...header} = view
    // Close the data object and the outer envelope after streaming the index.
    const prefix = Buffer.from(JSON.stringify({ ...recipient, data: header }).slice(0, -2) + ',"index":')
    const rawLength = prefix.length + frozen.data.length + suffix.length
    if (rawLength > limit) throw Error('本次响应超过目录容量限制')
    let segments = [prefix, frozen.data, suffix]
    let length = rawLength
    if (acceptsGzip && rawLength >= 4096) {
      // Independent gzip members allow different recipients to share the exact
      // same compressed index. A failed compressor may be retried on a later request.
      frozen.compressed ??= zip(frozen.data, { level: 2 }).catch(error => {
        frozen.compressed = undefined
        throw error
      })
      const packed = await frozen.compressed
      const head = gzipSync(prefix, { level: 1 })
      const size = head.length + packed.length + packedSuffix.length
      if (size < rawLength) {
        segments = [head, packed, packedSuffix]
        length = size
      }
    }
    if (res.destroyed || res.headersSent) return true
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': length,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Accept-Encoding',
      ...(length < rawLength ? { 'Content-Encoding': 'gzip' } : {}),
    })
    // Respect the socket's high water mark, especially on a slow or paused LAN.
    await pipeline(Readable.from(chunks(segments), { objectMode: false, highWaterMark: chunkSize }), res)
    return true
  }
}

export async function decodeResponse(bytes, encoding, limit, catalog) {
  if (bytes.length > limit) throw Error('团队响应超过容量限制')
  if (!encoding || encoding === 'identity') return bytes
  if (encoding !== 'gzip' || !catalog) throw Error('团队响应编码不支持')
  return unzip(bytes, { maxOutputLength: limit })
}
