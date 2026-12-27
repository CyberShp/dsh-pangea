import { watch } from 'node:fs'
import { open } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'

// A missing object or an unrelated line in a log is not an offline array.
// Accept only an explicit failure from the command entry point, even on exit 0.
export function arrayBlockReason(row) {
  if (row?.target !== 'array' || row.blocked || row.timed_out) return ''
  const command = String(row.command || '').trim()
  const attach = command.match(/^(?:\S+\/)?diagsh\s+['"]?--attach=\\?\*(\d+)['"]?(?:\s|$)/)
  if (!attach && !/^(?:\S+\/)?(?:anytest|diagnose_usr|pgd)(?:\s|$)/.test(command)) return ''
  for (const output of [row.stderr, row.stdout]) {
    const message = String(output || '').trim().replace(/^(?:(?:diagsh|anytest|error|failed|错误|失败)\s*[:：]\s*)+/i, '')
    if (/^(?:(?:阵列|系统|环境)(?:尚未|未)开工|(?:array|system|environment) (?:is )?not (?:ready|started))[.。!！]?$/i.test(message)) {
      return '阵列环境未开工'
    }
    const match = message.match(/^(?:process\s*\*?(\d*)\s*(?:is )?not (?:running|started)|(?:目标)?进程\s*\*?(\d*)\s*(?:尚未|未)(?:启动|拉起|运行|开工))[.。!！]?$/i)
    if (!match) continue
    const code = match[1] || match[2]
    if (code && attach && code !== attach[1]) continue
    if (attach || /^diagnose_usr\b/.test(command)) return '阵列目标进程未运行'
  }
  return ''
}

// The external gateway appends receipts before returning them. Follow just
// the new bytes so cancellation works even if the worker never submits JSON.
// Also drain before another gateway call and on completion in case file
// notifications are coalesced or unavailable.
export async function followArrayReceipts(file, onBlock, onReceipt) {
  const handle = await open(file, 'r')
  const decoder = new StringDecoder('utf8')
  let pending = Promise.resolve()
  let tail = ''
  let closed = false
  function drain() {
    if (closed) return pending
    pending = pending.then(async () => {
      const lines = (tail + decoder.write(await handle.readFile())).split('\n')
      tail = lines.pop()
      for (const line of lines) {
        if (!line) continue
        const row = JSON.parse(line)
        onReceipt?.(row)
        if (row.phase === 'worker' && row.kind === 'exec' && arrayBlockReason(row)) {
          onBlock(row)
          break
        }
      }
    })
    return pending
  }
  let watcher
  try {
    watcher = watch(file, { persistent: false }, () => drain().catch(() => {}))
    watcher.on('error', () => watcher.close())
  } catch { /* The synchronous gateway and completion checks still apply. */ }
  return {
    drain,
    async close() {
      watcher?.close()
      const final = drain()
      closed = true
      try { await final } finally { await handle.close() }
    },
  }
}
