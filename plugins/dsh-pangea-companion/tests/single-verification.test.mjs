import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { liveVerificationRouteHandler } from '../src/index.js'

const start = { action: 'start', mode: 'fault_injection', run_id: 'run', fault_injection_task_id: 't',
  fault_injection_build_id: 'B', case_keys: ['u/b'] }

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-single-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const keys = ['u/a', 'u/b', 'u/c']
  const task = {
    id: 't', run_id: 'run', pushed_builds: [{ build_id: 'B' }], case_keys: keys,
    cases: keys.map(key => ({ case_key: key, display_id: 'TC01', linked_risk_ids: [key + '/risk'] })),
    analysis_context: { risks: keys.map(key => ({ risk_id: key + '/risk' })) },
    result: {
      points: [
        { id: 'a', case_keys: ['u/a', 'u/b'], marker_strings: ['A'] },
        { id: 'b', case_keys: ['u/b'], depends_on: ['a'], marker_strings: ['B'] },
        { id: 'c', case_keys: ['u/c'], marker_strings: ['C'] },
      ],
      profiles: keys.map(key => ({ case_key: key, point_ids: [key.slice(-1)], steps: ['trigger ' + key],
        safety: { setup: ['prepare'], cleanup: ['restore'], cleanup_verify: ['check'] } })),
      delivery: { marker_strings: ['common', 'A', 'B', 'C'], replace_files: [{ artifact: 'app' }] },
    },
  }
  const started = []
  const service = { start: async input => { started.push(input); return { id: 'lv' } }, getLocks: () => ({}) }
  const request = async data => {
    const get = typeof data === 'string'
    const req = Object.assign(Readable.from(get ? [] : [JSON.stringify(data)]), {
      method: get ? 'GET' : 'POST', url: get ? data : '/', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(status) { this.status = status }, end(body) { this.body = JSON.parse(body) } }
    await liveVerificationRouteHandler(req, res, service, { read: async () => task }, {}, { resolveRoot: async () => root })
    return res
  }
  return { task, started, request }
}

test('scoped start and preview derive one saved case, dependencies, safety and markers from the pushed task', async t => {
  const { request, task, started } = await fixture(t)
  const preview = await request('/?view=case-scope&run_id=run&fault_injection_task_id=t&fault_injection_build_id=B&case_key=u%2Fb')
  assert.equal(preview.status, 200)
  assert.deepEqual(preview.body.points, ['a', 'b'])
  assert.deepEqual(preview.body.cleanup, ['restore'])
  assert.equal(started.length, 0)
  const extra = ['unrelated']
  const response = await request({ ...start, targets: extra, profiles: extra, points: extra,
    replace_files: extra, marker_strings: extra, analysis_context: { risks: extra } })
  assert.equal(response.status, 202)
  const [input] = started
  assert.deepEqual(input.targets.map(t => [t.target_key, t.source_run_id, t.source_fi_task_id]), [['u/b', 'run', 't']])
  assert.deepEqual(input.points.map(p => p.id), preview.body.points)
  assert.deepEqual(input.profiles, [task.result.profiles[1]])
  assert.deepEqual(input.replace_files, task.result.delivery.replace_files)
  assert.deepEqual(input.marker_strings, ['common', 'A', 'B'])
  assert.deepEqual(input.analysis_context.risks.map(r => r.risk_id), ['u/b/risk'])
  const { case_keys, ...whole } = start
  assert.equal((await request(whole)).status, 202)
  assert.equal(started[1].targets.length, 3)
})

test('invalid scope, ambiguous profiles or unsafe dependencies never fall back to the full task', async t => {
  const { request, task, started } = await fixture(t)
  for (const patch of [{ mode: 'direct_risk' }, { fault_injection_build_id: 'A' }, { fault_injection_task_id: '' },
    { run_id: 'other' }, ...[[], null, [''], ['TC01'], ['u/a', 'u/b'], ['missing']].map(case_keys => ({ case_keys }))]) {
    assert.equal((await request({ ...start, ...patch })).status, 400, JSON.stringify(patch))
  }
  for (const id of ['missing', 'b', 'c']) {
    task.result.points[1].depends_on = [id]
    assert.equal((await request(start)).status, 400)
  }
  task.result.points[1].depends_on = []
  task.result.profiles.push(task.result.profiles[1])
  assert.equal((await request(start)).status, 400)
  task.result.profiles = []
  assert.equal((await request(start)).status, 400)
  assert.equal(started.length, 0)
})
