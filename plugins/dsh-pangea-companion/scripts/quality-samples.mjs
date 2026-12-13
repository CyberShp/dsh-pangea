// A small repeatable experiment based on the synthetic Agent fixture. Keep
// labels and the reference oracle out of the generator's source directory.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sourceDigest } from './evaluate-quality.mjs'

const [fixture, output] = process.argv.slice(2)
if (!fixture || !output) throw new Error('usage: node scripts/quality-samples.mjs WORKER_BUSINESS_SEMANTICS_DIR NEW_DIR')
const hashes = {
  'CONTRACT.md': '8d578225a5ababb7fb44c9f30829276e045904ff8e2a0688122f7f99b1de99f2',
  'queue.c': '006f915ffc57957d3009f7b2f0908ae1b4a8ad35281ec0eb6d0ee0bd03f2a3f4',
  'queue.lua': '435c1ad7b7ba1446de3cb26262bd7304f21ae0a43da6279ed55211ab52ea533c',
}
const inputs = {}
for (const [name, expected] of Object.entries(hashes)) {
  const text = (await readFile(path.join(fixture, name), 'utf8')).replaceAll('\r\n', '\n')
  if (createHash('sha256').update(text).digest('hex') !== expected) throw new Error('夹具已变更，请重新核对基线：' + name)
  inputs[name] = text
}
const variants = [
  ['Q01', 'queue.c'], ['Q02', 'queue.lua', 'jobs[tonumber(id)].watching = nil', 'jobs[tonumber(id)].watching = {}'],
  ['Q03', 'queue.c', '\n        jobs[id].watching = 0;', '\n        jobs[id].watching = 1;'], ['Q04', 'queue.lua'],
]
await mkdir(output)
await mkdir(path.join(output, 'labels'))
for (const [id, file, oldText, replacement] of variants) {
  if (oldText && inputs[file].split(oldText).length !== 2) throw new Error('退订分支无法唯一匹配')
  const root = path.join(output, 'inputs', id)
  const repo = path.join(root, 'queue')
  await mkdir(repo, { recursive: true })
  await writeFile(path.join(repo, 'CONTRACT.md'), inputs['CONTRACT.md'])
  await writeFile(path.join(repo, file), oldText ? inputs[file].replace(oldText, replacement) : inputs[file])
  const label = {
    id, source_sha256: await sourceDigest(root), issues: oldText ? ['unwatch-still-notifies'] : [],
    branches: ['cancel-queued', 'cancel-running', 'unsubscribe', 'group-selection', 'print-failure', 'cancel-preempts-failure', 'reset'],
  }
  await writeFile(path.join(output, 'labels', id + '.json'), JSON.stringify(label, null, 2) + '\n')
}
