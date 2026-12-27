import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probePolicy, managementCommand, livePortAccess } from '../src/execution/direct-probe-policy.js'
import { checkDangerousCommand } from '../src/execution/ssh.js'

const endpoint = { ip: '192.0.2.1', username: 'tester', port: 22 }
const nic = { kind: 'physical', name: 'ens5f0', collectedAt: 'new', bdf: '0000:02:00.1', link: 'up', ips: [] }
function policy({ device, port, row, scan, ep, pair, binding } = {}) {
  const active = { ...nic, ...row }
  const host = { id: 'h', kind: 'host', connectionIds: ['id'], address: endpoint.ip,
    ports: [{ id: 'p', link: 'up', hostObserved: active, ...port }],
    hostDiscovery: { profile: { id: 'id', ip: endpoint.ip }, collectedAt: 'new', ...scan }, ...device }
  return probePolicy({ devices: [host], bindingRevisions: binding }, [
    { id: 'id', host: { ...endpoint, ...ep }, ...(pair && { array: endpoint }) },
  ])['h/p']
}

test('显式允许范围不能绕过管理路径，独立物理口未配置范围时允许逐口勾选，不自动预选', () => {
  assert.equal(policy().allowed, true)
  assert.equal(policy().preselected, false)
  const ep = { test_resources: { data_nics: [nic.name] } }
  assert.equal(policy({ ep }).preselected, true)
  assert.equal(policy({ ep, pair: true }).preselected, false)
  for (const patch of [
    { device: { connectionIds: [] } }, { device: { connectionIds: ['other'] } },
    { row: { kind: 'virtual' } }, { row: { bond: 'bond4' } }, { row: { kind: 'vlan' } },
    { row: { ips: ['192.0.2.1/24'] } }, { row: { parent: 'eth0' } },
    { row: { wwpn: '0x01' } }, { row: { lldpNeighbor: {} } }, { row: { collectedAt: 'old' } },
    { scan: { failedAt: 'now' } }, { scan: { system: { virtual: true } } },
    { port: { link: 'unknown' } }, { row: { link: 'down' } },
    { ep: { protected: { strict_isolation: true } } }, { ep: { test_resources: { data_nics: ['eth5'] } } },
    { ep: { ...ep, protected: { mgmt_nics: [nic.name] } } },
    { ep: { ...ep, protected: { mgmt_ips: ['2001:db8::1'] } },
      scan: { logical: [{ name: 'vlan7', parent: nic.name, ips: ['2001:db8:0:0::1/64'] }] } },
  ]) assert.equal(policy(patch).allowed, false, JSON.stringify(patch))
  assert.notEqual(policy().revision, policy({ binding: { 'host:id': 9 } }).revision)
  assert.notEqual(policy().revision, policy({ row: { bdf: '0000:02:01.0' } }).revision)
  assert.equal(policy().revision, policy({ row: { collectedAt: 'later' }, scan: { collectedAt: 'later' } }).revision)
})

test('实际管理路由、上层 VLAN、当前地址和物理在线回执缺一不可，预检命令固定且只读', () => {
  assert.equal(checkDangerousCommand(managementCommand).blocked, false)
  const execute = (...lines) => livePortAccess(lines.join('\n'), endpoint)(nic).allowed
  const header = ['PROBE_ROUTE 192.0.2.2 dev vlan8 src 192.0.2.1', 'PROBE_SSH 192.0.2.1']
  const current = 'PROBE_PHY ens5f0 02:00:00:00:00:01'
  const end = 'PROBE_END'
  assert.equal(execute(...header, current, end), true)
  assert.equal(execute(...header, end), false)
  assert.equal(execute(...header, current), false)
  assert.equal(execute(current, end), false)
  assert.equal(execute(...header, current, 'PROBE_LOWER vlan8 bond0', 'PROBE_LOWER bond0 ens5f0', end), false)
  assert.equal(execute(...header, current, '3: ens5f0 inet 192.0.2.1/24', end), false)
  assert.equal(execute(...header, current, '5: other@ens5f0 inet 192.0.2.1/24', 'PROBE_LOWER other ens5f0', end), false)
})
