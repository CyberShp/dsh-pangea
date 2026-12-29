import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { link, mkdtemp, realpath, rm, truncate, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import test from 'node:test'
import { consumeVerified } from '../src/burn-gate.js'

async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(os.tmpdir(), 'burn-gate-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, '中文 主包.bin')
  const bytes = randomBytes(2 * 1024 * 1024 + 3)
  await writeFile(path, bytes)
  return { bytes, row: { path, actual_size: bytes.length, package_sha256: createHash('sha256').update(bytes).digest('hex') } }
}

test('复核后仅在回调内从同一独占句柄读取一次，拒绝同时使用与过期读取', async t => {
  const { bytes, row } = await fixture(t)
  let late
  const result = await consumeVerified(row, async file => {
    assert.equal(file.path, undefined)
    assert.equal(file.actual_size, row.actual_size)
    late = file.stream
    await assert.rejects(consumeVerified(row, assert.fail), { code: 'BURN_BUSY' })
    assert.deepEqual(await buffer(file.stream()), bytes)
    return 123
  })
  assert.equal(result, 123)
  await assert.rejects(buffer(late()), { code: 'BURN_EXPIRED' })
  await assert.rejects(consumeVerified(row, async file => {
    for await (const chunk of file.stream()) { assert.ok(chunk.length); break }
  }), { code: 'BURN_INCOMPLETE' })
  await assert.rejects(consumeVerified(row, async () => { throw new Error('consumer failed') }), /consumer failed/)
  await consumeVerified(row, async () => {})
})

test('烧包读取拒绝同大小篡改、截断、硬链接和缺失，失败前不向执行器暴露任何字节', async t => {
  const { bytes, row } = await fixture(t)
  const reject = () => assert.rejects(consumeVerified(row, assert.fail), { code: 'BURN_FILE_CHANGED' })
  await link(row.path, row.path + '.link')
  await reject()
  await rm(row.path + '.link')
  bytes[0] ^= 1
  await writeFile(row.path, bytes)
  await reject()
  await truncate(row.path, 1)
  await reject()
  await rm(row.path)
  await reject()
})

test('POSIX 上复核完成至首次读取前文件被替换，无文件或状态字节外泄', { skip: process.platform === 'win32' }, async t => {
  const { row } = await fixture(t)
  const one = Buffer.from('X')
  await writeFile(row.path, one)
  row.actual_size = one.length
  row.package_sha256 = createHash('sha256').update(one).digest('hex')
  await assert.rejects(consumeVerified(row, async file => {
    await rm(row.path)
    for await (const chunk of file.stream()) assert.fail('意外收到 ' + chunk.length + ' 字节')
  }), { code: 'BURN_FILE_CHANGED' })
})
