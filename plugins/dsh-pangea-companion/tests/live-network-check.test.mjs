import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { compareNetwork, networkScope } from '../src/live-network-check.js'
import { LiveVerificationService, buildStage0ProbeCommand, parseStage0Snapshot, resolvePortSlotSpecs } from '../src/live-verification.js'
import { loadPangeaVerify } from '../src/pangea-verify-bridge.js'
import { liveIssue, liveProcess } from '../src/verification-process.js'

const frame = (...rows) => ['PANGEA_PREFLIGHT_OK', '---PANGEA_SNAP_BEGIN---', ...rows, '---PANGEA_SNAP_END---'].join('\n')
const parse = (...rows) => parseStage0Snapshot(frame(...rows))

test('业务 IP 唯一归属独立默认路由接口时可用，SSH 回程、歧义和共用下层仍保护', async () => {
  const ip = '192.0.2.7'
  const saved = { sshIp:'198.51.100.2', dataIps:[ip], requestedPort:'data0' }
  const base = [
    'SSH_CONN:198.51.100.1 5000 198.51.100.2 22', 'SSH_DEV:ctl0',
    'DEF_DEV:default via 192.0.2.1 dev data0', 'ADDR:2: ctl0 inet 198.51.100.2/24',
    'ADDR:3: data0 inet 192.0.2.7/24', 'ADDR:PANGEA_ADDR_OK',
  ]
  const read = (lines, extra) => parseStage0Snapshot(frame(...lines), { ...saved, ...extra })
  const independent = read(base)
  assert.deepEqual(independent.mgmt_nics, ['ctl0'])
  assert.deepEqual(independent.available_data_ips, [ip])
  assert.deepEqual(independent.available_data_nics, ['data0'])
  assert.deepEqual(independent.available_data_nics, read(base, {dataNics:['data0']}).available_data_nics)
  for (const [rows, extra] of [
    [base.slice(1)], [base.filter(s => !s.startsWith('SSH_DEV:'))], [base.slice(0, -1)],
    [[...base, 'ADDR:4: eth3 inet 198.51.100.2/24']],
    [[...base, 'ADDR:4: eth3 inet 192.0.2.7/24']], [[...base, 'ADDR:3: data0 inet 192.0.2.8/24']],
    [[...base, 'LOWER:ctl0 bond0', 'LOWER:bond0 data0']],
    [[...base, 'LOWER:ctl0 eth0', 'LOWER:data0 eth0']],
    [[...base, 'LOWER:data0 ctl0']], [[...base, 'SSH_DEV:data0']],
    [base, { configuredMgmtIps:[ip] }], [base, { configuredMgmtNics:['data0'] }], [base, { dataIps:[] }],
  ]) {
    const snap = read(rows, extra)
    assert.ok(snap.mgmt_nics.includes('data0'))
    assert.ok(!snap.available_data_ips.includes(ip))
    assert.equal(snap.requested_management_port, true)
  }
  const service = new LiveVerificationService({})
  const run = rows => service.runPreflight({
    environment:{host:{ip:saved.sshIp,test_resources:{data_ips:[ip]}}},
    record:{mode:'case',task_hints:{host_ip:ip}}, execLogged: async () => ({
      success:true,command_id:'probe',stdout:frame(...rows),
    }),
  })
  assert.equal((await run(base)).ok, true)
  assert.match((await run([...base, 'LOWER:ctl0 data0'])).error, /管理链路冲突/)
})

test('同槽同号按控解析，支持设备库、Dorado 和原有表达，跳过无关编号', () => {
  const hardware = parse(
    'ARRAY_PORT:A.IOM0.P0 nic=eth0 LINK_UP',
    'ARRAY_PORT:22 B0-0 LINK_DOWN nic=eth1',
    'ARRAY_PORT:CTE2.IOM0.P0 nic=eth2',
    'ARRAY_PORT:id=CTD.IOM0.P0 ctrl=D nic=eth3',
    'LINK:ens0f0 UP',
  ).port_map
  const ports = value => resolvePortSlotSpecs(value, hardware).matched_ports.map(p => p.nic)
  for (const id of ['B.IOM0.P0', 'b0-0', 'Slot-Port: B0-0', 'CTE1.IOM0.P0', 'B控0槽0口']) {
    assert.deepEqual(ports([id]), ['eth1'], id)
    assert.deepEqual(ports(id), ['eth1'], id)
  }
  assert.deepEqual(ports(['A.IOM0.P0', 'C0-0', 'D控0槽0口']), ['eth0', 'eth2', 'eth3'])
  assert.deepEqual(ports(['B0-0.log', 'B.IOM0.P0.log', 'E.IOM0.P0', 'ver-B0-0', '任务编号 B0-0', '开关B0-01x']), [])
  assert.deepEqual(ports('0槽0口').slice(0, 4), ['eth0', 'eth1', 'eth2', 'eth3'])
  const unqualified = parse('ARRAY_PORT:IOM0.P0 UP nic=eth4').port_map
  assert.deepEqual(resolvePortSlotSpecs('B.IOM0.P0', unqualified).matched_ports, [])
})

test('复查命令只读取网络，能区分无地址、读数缺失和采集失败', { skip: process.platform === 'win32' }, async () => {
  const command = buildStage0ProbeCommand({ networkOnly: true, probeDoradoLinks: true })
  const fake = [
    'ip() { case "$2" in addr) return "$RESULT" ;; link) echo "eth0 UP" ;; esac; }',
    'anytest() { echo "portid slot-port link_status"; echo "1 A0-0 LINK_UP"; return "$RESULT"; }',
    'timeout() { shift; "$@"; }',
  ]
  const observe = async code => {
    const sh = ['RESULT=' + code, ...fake, command].join('\n')
    const { stdout } = await promisify(execFile)('sh', ['-c', sh])
    return parseStage0Snapshot(stdout)
  }
  const ok = await observe(0)
  assert.deepEqual(ok.dorado_links, { 'A0-0': 'LINK_UP' })
  assert.equal(ok.addresses_read, true)
  const partial = await observe(1)
  assert.equal(partial.addresses_read, undefined)
  assert.equal(partial.dorado_links, undefined)
})

test('控制器寻址按本次选择核对管理口，不把接线或目标提示授权给执行器', () => {
  const input = frame('ARRAY_PORT:id=CTE0.IOM0.P0 nic=mgmt0', 'ARRAY_PORT:B.IOM0.P0 nic=data0')
  const probe = requestedPort => parseStage0Snapshot(input, { configuredMgmtNics: ['mgmt0'], requestedPort, strictIsolation: true })
  assert.equal(probe('A.IOM0.P0').requested_management_port, true)
  assert.equal(probe('B0-0').requested_management_port, undefined)
  assert.deepEqual(probe('B.IOM0.P0').whitelisted_data_nics, [])
})

test('复查按本次条件和对照路径定位，缺失快照、缺失端口与已变化分开', () => {
  const network = { host: { name: '主机' }, array: { name: '阵列' },
    links: [{ a: { role: 'array', device: '阵列', slot_port: 'A1-0' }, b: { role: 'host', device: '主机' } }],
    paths: {
    target: { host_nic: 'ens0', array_port: 'B.IOM1.P0' }, control: { host_nic: 'ens2', array_port: 'A.IOM1.P0' },
  } }
  const scope = networkScope(network, { host_nic: 'ens1' })
  assert.deepEqual(scope.host.ports, ['ens1', 'ens2'])
  assert.deepEqual(networkScope(undefined), {})
  const host = parse('LINK:ens1 UP', 'LINK:ens2 DOWN', 'ADDR:2: ens1 inet 192.0.2.111/24', 'ADDR:PANGEA_ADDR_OK')
  const array = parse('DORADO:portid slot-port link_status', 'DORADO:13 B1-0 LINK_UP', 'DORADO:14 A1-0 LINK_DOWN')
  const start = { host, array }
  const run = after => compareNetwork(scope, start, after, resolvePortSlotSpecs)
  const { rows, ...summary } = run(start)
  assert.deepEqual(summary, { status: 'unchanged', checked: 6, unknown: 0, changes: [] })
  assert.equal(rows.length, 6)
  assert.ok(rows.every(row => row.status === 'unchanged' && row.before === row.after && !row.unknown))
  assert.deepEqual(rows.filter(row => row.target === 'array').map(row => [row.port, row.roles]), [
    ['B.IOM1.P0', ['target']], ['A.IOM1.P0', ['control']],
  ])
  const alias = networkScope(network, { array_port: 'A1-0' })
  const shared = compareNetwork({ array: alias.array }, start, start, resolvePortSlotSpecs)
  assert.equal(shared.checked, 1)
  assert.deepEqual(shared.rows[0].roles, ['target', 'control'])
  assert.equal(shared.rows[0].before, 'DOWN')
  assert.equal(run({}).status, 'unknown')
  const partial = run({ host, array: parse('DORADO:portid slot-port link_status', 'DORADO:14 A1-0 LINK_DOWN') })
  assert.equal(partial.status, 'unknown')
  assert.deepEqual(partial.changes, [{ target: 'array', port: 'B.IOM1.P0', field: 'link', before: 'UP', after: '未采到', unknown: true }])
  const moved = run({ host: parse('LINK:ens1 UP', 'LINK:ens2 DOWN', 'ADDR:PANGEA_ADDR_OK'), array })
  assert.equal(moved.status, 'changed')
  assert.deepEqual(moved.changes, [{ target: 'host', port: 'ens1', field: 'ips', before: '192.0.2.111', after: '无', unknown: false }])
  const missingRead = run({ host: parse('LINK:ens1 UP', 'LINK:ens2 DOWN'), array })
  assert.equal(missingRead.status, 'unknown')
  assert.equal(missingRead.checked, 4)
})

test('同一 bond 下的两条物理路径分别复查，业务 VLAN 和中间 bond 合并为共享项', () => {
  const leg = nic => ({
    host_physical_nic: nic, host_nic: 'bond0.90',
    host_candidates: [
      { nic: 'bond0.90', via: [nic, 'bond0', 'bond0.90'] },
      { nic: 'bond0.91', via: [nic, 'bond0', 'bond0.91'] },
    ],
  })
  const network = { host: { name: '测试主机' }, links: [],
    paths: { target: leg('ens2f0'), control: leg('ens2f1') } }
  const scope = networkScope(network, { host_nic: 'bond0.90@bond0' })
  assert.deepEqual(scope.host.ports, ['ens2f0', 'bond0', 'bond0.90', 'ens2f1'])
  const snap = (state, address, complete = true) => ({ host: parse(
    'LINK:ens2f0          ' + state + '    00:01:02:03:04:05',
    'LINK:ens2f1          UP      00:01:02:03:04:06',
    'LINK:bond0           UP      00:01:02:03:04:05',
    'LINK:8: bond0.90@bond0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 state UP mode DEFAULT',
    'ADDR:8: bond0.90@bond0 inet ' + address + '/24 brd 198.51.100.255 scope global bond0.90',
    'ADDR:8: bond0.90@bond0 inet6 fe80::42/64 scope link',
    complete ? 'ADDR:PANGEA_ADDR_OK' : '',
  ) })
  const start = snap('UP', '198.51.100.9')
  const result = compareNetwork(scope, start, snap('DOWN', '198.51.100.10'), resolvePortSlotSpecs)
  assert.equal(result.checked, 8)
  assert.equal(result.unknown, 0)
  assert.equal(result.rows.length, 8)
  assert.deepEqual(result.rows.filter(row => row.status === 'changed'), [
    { target: 'host', port: 'ens2f0', field: 'link', before: 'UP', after: 'DOWN', unknown: false, status: 'changed', roles: ['target'] },
    { target: 'host', port: 'bond0.90', field: 'ips', before: '198.51.100.9', after: '198.51.100.10',
      unknown: false, status: 'changed', roles: ['target', 'control'] },
  ])
  assert.deepEqual(result.rows.find(row => row.port === 'ens2f1').roles, ['control'])
  const partial = compareNetwork(scope, start, snap('UP', '198.51.100.10', false), resolvePortSlotSpecs)
  assert.equal(partial.status, 'unknown')
  assert.equal(partial.unknown, 4)
  assert.ok(partial.rows.filter(row => row.field === 'ips').every(row => row.status === 'unknown' && row.after === '未采到'))
  const override = networkScope(network, { host_nic: 'bond0.91' })
  assert.deepEqual(override.host.roles['bond0.91'], ['target'])
  assert.deepEqual(override.host.roles['bond0.90'], ['control'])
  assert.deepEqual(override.host.roles.bond0, ['target', 'control'])
  assert.ok(override.host.ports.includes('ens2f0'))
})

test('未选路径按本次端口核对，角色留空，不借用设备库存的灯态和 IP', () => {
  const host = { role: 'host', device: '主机', port: 'ens2f0', link_status: 'LINK_UP', ips: ['198.51.100.7'] }
  const scope = networkScope({ host: { name: host.device }, links: [{ a: host, b: { role: 'switch' } }] })
  const failed = compareNetwork(scope, {}, {}, resolvePortSlotSpecs)
  assert.equal(failed.status, 'unknown')
  assert.equal(failed.checked, 0)
  assert.equal(failed.unknown, 2)
  assert.ok(failed.rows.every(row => !row.roles.length && row.before === '未采到' && row.after === '未采到'))
})

const engine = await loadPangeaVerify()
for (const unified of [false, true]) for (const status of ['changed', 'unknown', 'unchanged']) {
  const skip = unified && !engine && !process.env.PANGEA_VERIFY_ROOT && '需要指定固定版本的 PANGEA_VERIFY_ROOT'
  test((unified ? '统一网关' : '内置网关') + '保留目标与对照路径，清理后按端口实测回读，复查不修改业务判定 ' + status, { skip }, async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'verification-network-check-'))
    const profiles = [
      { id: 'h', name: '主机', host: { ip: '192.0.2.3', username: 'fixture' } },
      { id: 'a', name: '阵列', array: { ip: '192.0.2.4', username: 'fixture' } },
    ]
    const topology = {
      revision: 1, devices: [
        { id: 'h', kind: 'host', name: '主机', address: '192.0.2.3', ports: ['ens1', 'ens2'].map(name => ({ id: name, name })) },
        { id: 'a', kind: 'array', name: '阵列', address: '192.0.2.4', discovery: { collectedAt: 'old' },
          ports: ['A', 'B'].map(c => ({ id: c, name: c + '.IOM0.P0',
            observed: { slotPort: c + '0-0', collectedAt: 'old', linkStatus: 'LINK_DOWN' } })) },
      ],
      networks: [{ id: 'n', name: '双路径', deviceIds: ['h', 'a'], links: ['A', 'B'].map((c, i) => ({
        a: { deviceId: 'h', portId: 'ens' + (i + 1) }, b: { deviceId: 'a', portId: c },
      })) }],
    }
    const probes = { host: [], array: [] }
    const exec = async (target, command) => {
      if (command === 'echo observe') return { success: true, exit_code: 0, stdout: 'observed' }
      probes[target].push(command)
      if (status === 'unknown' && target === 'host' && probes.host.length > 1) {
        return { success: false, exit_code: 1, stdout: '', stderr: 'could not read ports' }
      }
      const state = status === 'changed' && probes[target].length > 1 ? 'DOWN' : 'UP'
      const stdout = target === 'host'
        ? frame('LINK:ens1 ' + state, 'LINK:ens2 UP', 'LINK:bond0.30@bond0 UP',
          'ADDR:4: bond0.30@bond0 inet 198.51.100.90/24 scope global bond0.30', 'ADDR:PANGEA_ADDR_OK')
        : frame('DORADO:portid slot-port link_status', 'DORADO:1 A0-0 LINK_UP', 'DORADO:2 B0-0 LINK_' + state)
      return { success: true, exit_code: 0, stdout }
    }
    if (unified) t.mock.method(engine.mod.SshTransport.prototype, 'exec', exec)
    let workerInput
    let workerPrompt
    const service = new LiveVerificationService({
      topology: { read: async () => topology }, environments: { list: async () => profiles },
      ssh: unified ? { createSession: () => assert.fail('未使用统一网关') }
        : { exec: (alias, command) => exec(alias.split('/').at(-1), command) },
      runWorker: async ({ inputPath, prompt, cliPath, gatewayConfigPath }) => {
        workerInput = JSON.parse(await readFile(inputPath, 'utf8'))
        workerPrompt = prompt
        const response = await promisify(execFile)(process.execPath, [cliPath, 'exec', '--config', gatewayConfigPath,
          '--target', 'host', '--cmd', 'echo observe'])
        return { items: [{ target_key: 'case', business_outcome: 'met', observed_behavior: '完成业务观测',
          steps: [{ step_index: 1, observation: 'observed', evidence_command_ids: [JSON.parse(response.stdout).command_id] }],
          cleanup_verified: true }] }
      },
    })
    t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }) })
    const task = await service.start({ dataRoot: root, environment_id: 'network:n', mode: 'case',
      targets: [{ target_key: 'case', steps: ['执行观察'] }],
      network_selection: { host: 'h:h', array: 'a:a', revision: 1, paths: { target: [0], control: [1] } },
      task_hints: { array_port: 'A.IOM0.P0', host_nic: 'bond0.30' },
    })
    await Promise.all([...service.active.values()].map(item => item.done))
    const { task: done, transcript } = await service.get(root, task.id)
    assert.equal(done.status, 'completed', done.error)
    assert.equal(done.case_results[0].business_outcome, 'met')
    assert.equal(done.case_results[0].cleanup_verified, status === 'unchanged')
    assert.equal(done.cleanup.status, 'ok')
    assert.equal(workerInput.environment.manual_network.paths.target.controller, 'A')
    assert.equal(workerInput.environment.manual_network.paths.control.controller, 'B')
    assert.match(workerPrompt, /host_physical_nic.*host_nic.*host_candidates/)
    assert.match(workerPrompt, /同一 bond 的成员当作独立对照路径/)
    assert.match(workerPrompt, /交换机接线不能证明实际转发关系/)
    assert.deepEqual(workerInput.preflight.snapshots.array.whitelisted_data_nics, [])
    assert.equal(probes.host.length, 2)
    assert.equal(probes.array.length, 2)
    assert.match(probes.host[1], /PANGEA_NETWORK_CHECK/)
    assert.doesNotMatch(probes.host[1], /pci\/slots|ps -eo|anytest|ip -o route/)
    assert.ok(probes.array.every(command => command.includes('anytest sysshowport')))
    const result = done.cleanup.network_check
    assert.equal(result.status, status)
    const report = await service.getCaseReport(root, task.id)
    assert.equal(report.cleanup.network, status)
    assert.equal(Boolean(report.cleanup.recovery_problem), status !== 'unchanged')
    assert.equal(report.case_results[0].business_outcome, 'met')
    assert.equal(report.case_results[0].cleanup_verified, status === 'unchanged')
    const [summary] = await service.listSummaries(root)
    for (const view of [done, summary]) {
      assert.equal(liveIssue(view), status !== 'unchanged')
      assert.equal(liveProcess(view).states[3], { unchanged: 'done', unknown: 'unknown', changed: 'failed' }[status])
    }
    assert.deepEqual(service.getLocks(), {})
    if (status !== 'changed') return
    assert.equal(result.checked, 8)
    assert.equal(result.rows.length, 8)
    assert.deepEqual(result.rows.filter(row => row.status === 'changed').map(row => [row.port, row.roles]), [
      ['ens1', ['target']], ['B.IOM0.P0', ['control']],
    ])
    assert.deepEqual(result.rows.find(row => row.port === 'bond0.30' && row.field === 'ips'), {
      target: 'host', port: 'bond0.30', field: 'ips', before: '198.51.100.90', after: '198.51.100.90',
      unknown: false, roles: ['target'], status: 'unchanged',
    })
    assert.deepEqual(result.changes, [
      { target: 'host', port: 'ens1', field: 'link', before: 'UP', after: 'DOWN', unknown: false },
      { target: 'array', port: 'B.IOM0.P0', field: 'link', before: 'UP', after: 'DOWN', unknown: false },
    ])
    assert.equal(result.before_command_ids.length, 2)
    assert.equal(result.command_ids.length, 2)
    for (const id of result.command_ids) assert.ok(transcript.some(r => r.command_id === id && r.phase === 'post_check'))
  })
}
