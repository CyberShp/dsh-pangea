import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isAbsolute } from 'node:path'

const helper = fileURLToPath(new URL('./burn-gate.py', import.meta.url))
const fail = (code, message) => { throw Object.assign(new Error(message), { code, pipeline: true, statusCode: 409 }) }
const changed = () => fail('BURN_FILE_CHANGED', '文件缺失、大小或 SHA-256 与登记不符，请按原引用补取。')

// Node's regular file opens allow sharing on Windows. The bundled Python
// reader holds a no-share handle through both the hash and the optional read.
// A host consumer receives a single-use stream, never a path to reopen later.
export async function consumeVerified(row, consume) {
  const { path, actual_size, ...identity } = row
  if (!isAbsolute(path || '') || !Number.isSafeInteger(actual_size) || actual_size <= 0 ||
      !/^[a-f0-9]{64}$/.test(identity.package_sha256)) changed()
  const python = process.env.PANGEA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const child = spawn(python, ['-I', '-S', '-B', '-X', 'utf8', helper], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  })
  const closed = new Promise(resolve => {
    child.once('error', () => resolve(-1))
    child.once('close', resolve)
  })
  child.stdin.on('error', () => {}) // Child exit is checked below.
  const reader = child.stdout[Symbol.asyncIterator]()
  let readable = false
  try {
    child.stdin.write(JSON.stringify([path, actual_size, identity.package_sha256]) + '\n')
    const status = (await reader.next()).value?.toString()
    if (status === 'M') changed()
    if (status === 'B') fail('BURN_BUSY', '构建包被占用或无法独占读取，请关闭占用程序后重试。')
    if (status !== 'V') fail('BURN_UNAVAILABLE', '无法完成烧包前复核，请检查宿主 Python 环境。')
    readable = true
    let complete = false
    async function* stream() {
      if (!readable) fail('BURN_EXPIRED', '本次烧包读取已结束，请重新复核。')
      readable = false
      child.stdin.end('R')
      let bytes = 0
      for await (const block of reader) {
        bytes += block.length
        if (bytes > actual_size) changed()
        yield block
      }
      if (bytes !== actual_size || await closed !== 0) changed()
      complete = true
    }
    const result = await consume({ ...identity, actual_size, stream })
    if (!readable && !complete) fail('BURN_INCOMPLETE', '烧包执行器未完整读取已校验文件。')
    return result
  } finally {
    readable = false
    if (!child.stdin.writableEnded) child.stdin.end()
    else if (child.exitCode == null) child.kill()
    await closed
  }
}
