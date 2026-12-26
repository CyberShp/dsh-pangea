import test from 'node:test'
import assert from 'node:assert/strict'
import { activitySnapshot, verificationReceipts, verificationArchiveScene } from '../src/verification-activity.js'
import { LiveActivity } from '../src/live-activity.js'
import { queryPath } from '../src/verification-scene-data.js'

const end = (role, device, port) => ({ role, device, port, ips: ['10.23.4.5'], link_status: 'LINK_UP' })
const network = {
  revision: 7,
  host: { name: '太行' }, array: { name: 'Dorado', login_controller: 'B' },
  links: [
    { b: end('host', '太行', 'eth0'), a: end('array', 'Dorado', 'A.IOM0.P1'), note: 'PRIVATE',
      evidence: { source: 'tcpdump', strength: 'observed', checked_at: '2026-06-12T02:00:00.000Z', stale: true } },
    { b: end('host', '太行', 'eth1'), a: end('switch', 'Switch', 'X3') },
    { a: end('array', 'Dorado', 'B.IOM0.P1'), b: end('switch', 'Switch', 'X1'),
      evidence: { source: 'mac', strength: 'candidate', stale: false } },
  ],
  paths: {
    target: { link_indices: [0], host_nic: 'eth0', controller: 'A', array_port: 'A.IOM0.P1' },
    control: { link_indices: [1, 2], host_nic: 'bond1', host_physical_nic: 'eth1', controller: 'B', array_port: 'B.IOM0.P1' },
  },
}
const task = { id: 'lv-one', mode: 'case', environment: { network, array_ip: '10.23.4.5' } }
const entry = (command_id, command, patch) => ({ command_id, phase: 'worker', kind: 'exec', target: 'host', duration_ms: 239,
  command, at: '2026-06-12T02:01:12Z', exit_code: 0, stdout: 'PRIVATE', ...patch })

test('仅精确物理口查询关联选路，不从登录控、命令片段、逻辑接口和 Link UP 推测', () => {
  for (const command of ['ip link show', 'ip addr show dev eth00', 'ip link show dev bond1', 'ip link show dev eth0 && ls', 'ping eth0', 'ethtool eth0\n']) {
    assert.equal(queryPath(network, 'host', command), undefined)
  }
  assert.equal(queryPath(network, 'host', 'ip link show dev eth1'), 'control')
  assert.equal(queryPath(network, 'array', 'anytest show port A.IOM0.P1'), 'target')
  const transcript = [entry('c1', 'ip link show dev eth0'), entry('c2', 'anytest show port A.IOM0.P1', { target: 'array' }),
    entry('c3', 'anytest show port', { target: 'array' }), entry('c4', 'ethtool eth0', { blocked: true })]
  const rows = verificationReceipts(task, transcript)
  assert.deepEqual(rows.map(r => r.query_path), ['target', 'target', undefined, undefined])
  assert.deepEqual(rows.map(r => r.controller), [undefined, 'A', undefined, undefined])
  const { scene, groups } = activitySnapshot('live', task, transcript)
  assert.equal(groups[2].find(r => r.command_id === 'c1').duration_ms, 239)
  assert.equal(scene.paths[0].wires[0].a.device, '太行')
  assert.equal(scene.paths[0].wires[0].stale, true)
  assert.equal(scene.paths[1].wires[1].strength, 'candidate')
  assert.equal(scene.paths[1].wires[1].a.port, 'X1')
  assert.deepEqual(scene.readings, [])
  assert.doesNotMatch(JSON.stringify(scene), /10\.23\.4\.5|PRIVATE|LINK_UP/)
  const stale = structuredClone(task)
  stale.environment.network.links[1].b.device = '其他设备'
  assert.equal(verificationArchiveScene(stale, []).paths.length, 1)
  assert.deepEqual(verificationArchiveScene({ id: 'old' }, transcript).paths, [])
})

test('执行中的指令只传查询角色，回执、用例目标、接口变化和恢复证据分别关联', async () => {
  const activity = new LiveActivity(network)
  await activity.gateway('/exec', { target: 'array', command: 'anytest show port A.IOM0.P1' }, async () => {
    const pending = await activity.read('running')
    assert.doesNotMatch(JSON.stringify(pending), /A\.IOM/)
    const row = activitySnapshot('live', { ...task, activity: pending }, []).groups[2][0]
    assert.equal(row.query_path, 'target')
    assert.equal(row.controller, 'A')
    assert.equal(row.started_at, row.at)
  })
  assert.deepEqual(await activity.read('running'), [])
  const data = { ...task, targets: [{ target_key: 'case1', steps: [{ action: '切换到 10.23.4.5', expected: '等待 fe80::1234' }] }],
    case_results: [{ target_key: 'case1', business_outcome: 'not_met', observed_behavior: '2001:db8::100 没有响应',
      evidence_command_ids: ['c2', 'c4', 'c9'], steps: [{ step_index: 1, observation: 'token=PRIVATE', evidence_command_ids: ['c2'] }] }],
    cleanup: { status: 'ok', network_check: { status: 'changed', before_command_ids: ['c1'], command_ids: ['c3', 'c4'],
      rows: [{ field: 'link', target: 'host', port: 'eth0', roles: ['target'], before: 'UP', after: 'DOWN', status: 'changed' }] } } }
  const transcript = [entry('c1', 'ls', { phase: 'preflight' }), entry('c2', 'ethtool eth0'),
    entry('c3', 'echo PANGEA_NETWORK_CHECK; ...', { phase: 'post_check' }), entry('c4', 'df', { session_id: 'elsewhere' })]
  const snap = activitySnapshot('live', data, transcript)
  assert.doesNotMatch(JSON.stringify(snap), /10\.23|fe80|2001:db8|PRIVATE|c4|c9/)
  assert.equal(snap.groups[2].find(r => r.command_id === 'c2').state, 'done')
  assert.equal(snap.groups[3][0].message, '复查组网端口')
  assert.deepEqual(snap.scene.facts.map(f => [f.label, f.state]), [['业务', 'issue'], ['清理', 'done'], ['端口复查', 'issue']])
  assert.deepEqual(snap.scene.readings[0].after_ids, ['c3'])
  assert.deepEqual(snap.scene.readings[0].before_ids, ['c1'])
  assert.equal(snap.scene.facts[0].ids[0], 'c2')
  assert.deepEqual(verificationArchiveScene(data, [...transcript, transcript[1]]).facts[0].ids, [])
})

test('旧任务的风险命中、业务未达预期和恢复失败不能互相代替', () => {
  const transcript = [entry('c1', 'ls'), entry('c2', 'df'), entry('c3', 'ps', { phase: 'post_check', target: 'array' })]
  const archived = verificationArchiveScene({ ...task, mode: 'fault_injection',
    draft_verdicts: [{ hit_command_id: 'c1', evidence_command_ids: ['c1', 'c2'], business_outcome: 'not_met', business_command_id: 'c2' }],
    cleanup: { status: 'ok', post_check: { command_id: 'c3', process_alive: false } } }, transcript)
  assert.deepEqual(archived.facts.map(f => [f.label, f.state, f.ids[0]]), [['触发', 'done', 'c1'], ['业务', 'issue', 'c2'], ['清理', 'failed', 'c3']])
  assert.equal(verificationArchiveScene({ ...task, mode: 'fault_injection',
    draft_verdicts: [{ hit_command_id: 'c1', evidence_command_ids: ['c2'] }] }, transcript).facts.length, 0)
})
