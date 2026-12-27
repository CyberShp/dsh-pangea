import test from 'node:test'
import assert from 'node:assert/strict'
import { probeDiagnostics } from '../src/probe-diagnostics.js'
import { probeInventory } from '../src/probe-inventory.js'
import { findTopologyPeers } from '../src/switch-peers.js'

const collectedAt = '2026-12-24T10:00:00Z'
const currentMac = '02:aa:bb:cc:dd:01'
const neighborMac = '02:aa:bb:cc:dd:02'
const secret = 'lab-secret-192.0.2.27'
const profile = { id: secret, ip: '192.0.2.27', username: 'admin-private', password: 'private-password' }
const endpoint = (device, index) => ({ deviceId: device.id, portId: device.ports[index].id })
function inventory() {
  const host = { id: 'private-host-id', name: '测试主机甲', kind: 'host',
    hostDiscovery: { profile, collectedAt }, ports: [
      { id: 'private-port-1', name: 'eno17', link: 'up',
        hostObserved: { kind: 'physical', name: 'eno17', link: 'up', currentMac, neighborMac, collectedAt } },
      { id: 'private-port-2', name: 'eno18', link: 'down',
        hostObserved: { name: 'eno18', link: 'down', collectedAt } },
    ] }
  const array = { id: 'private-array-id', name: '阵列乙', kind: 'array',
    discovery: { collectedAt, controllers: ['A'], profiles: [{ ...profile, controller: 'A' }, { id: secret }],
      unplaced: [{ source: 'C2', ports: [{ slotPort: 'C2-1', linkStatus: 'LINK_DOWN', mac: neighborMac }] }] },
    ports: [
      { id: 'private-rx-1', name: 'A.IOM4.P1', link: 'up', observed: { collectedAt, nic: 'eth17', nicMapping: 'explicit',
        slotPort: 'A4-1', linkStatus: 'LINK_UP', mac: '02:aa:bb:cc:dd:03' } },
      { id: 'private-rx-2', name: 'B.IOM3.P0', link: 'up', observed: { collectedAt, slotPort: 'B3-0', linkStatus: 'LINK_UP' } },
      { id: 'private-rx-3', name: 'A.IOM4.P2', link: 'up', observed: { collectedAt, slotPort: 'A4-2',
        linkStatus: 'LINK_UP', nicMapping: 'duplicate' } },
    ] }
  const devices = [host, array]
  const links = [{ a: endpoint(host, 1), b: endpoint(array, 1), label: secret }]
  const rows = findTopologyPeers(devices, links)
  const decisions = probeInventory(devices, rows, links)
  return { desktopVersion: '3.0.41', revision: 17, mixed: false, mapped: true, devices, links, rows,
    decisions, eligible: rows.filter(r => r.canProbe) }
}

test('匿名报告保留邻居未命中后仍可探测的主机口、已接线的 Down 口及各控缺失原因', () => {
  const data = inventory()
  const before = structuredClone(data)
  const text = probeDiagnostics(data)
  assert.deepEqual(data, before)
  assert.doesNotMatch(text, /private|测试主机甲|阵列乙|192\.0\.|eno17|eth17|IOM|02:aa:|dd:02|secret/)
  const report = JSON.parse(text)
  const [h, a] = report.devices
  assert.equal(report.desktopVersion, '3.0.41')
  assert.equal(report.revision, 17)
  assert.equal(report.progress, null)
  assert.deepEqual(report.links, [{ a: h.ports[1].id, b: a.ports[1].id }])
  assert.equal(report.rows[0].a, h.ports[0].id)
  assert.equal(report.rows[0].status, 'unresolved')
  assert.ok(h.ports[0].eligible && h.ports[0].canSend)
  assert.equal(h.ports[1].link, 'down')
  assert.deepEqual(a.ports.map(p => p.reasonCode), ['listen', 'controller', 'mapping', 'pending'])
  assert.deepEqual(a.ports.map(p => p.canListen), [true, false, false, false])
  assert.equal(a.ports[2].nicMapping, 'duplicate')
  assert.deepEqual(a.controllers.map(c => [c.id, c.bound, c.collected, c.mapped, c.unplaced]),
    [['A', true, true, 1, 0], ['B', false, false, 0, 0], ['C', false, false, 0, 1]])
  assert.equal(a.ports[3].mac, h.ports[0].neighborMac)
  assert.notEqual(a.ports[0].mac, h.ports[0].neighborMac)
})

test('不同格式 MAC 在主机、交换机和阵列间共用匿名编号，失败的旧记录不亮灯', () => {
  const data = inventory()
  const [h, a] = data.devices
  a.discovery.failedAt = 'later'
  h.ports[0].hostObserved.collectedAt = 'earlier'
  const sw = { id: secret, name: secret, kind: 'switch', switchDiscovery: { profile, collectedAt },
    ports: [{ id: secret, name: secret, link: 'up', switchObserved: { collectedAt, link: 'up',
      neighbors: [{ portId: '02AA.BBCC.DD01', systemName: secret, chassisId: '02AA-BBCC-DD02' }],
      macs: ['02AABBCCDD01', currentMac, '02-aa-bb-cc-dd-02', 'invalid'] } }] }
  data.devices.push(sw)
  const result = JSON.parse(probeDiagnostics({ ...data, rows: [], decisions: [], eligible: [] }))
  const [host, array, bridge] = result.devices
  const [p] = host.ports
  assert.equal(p.link, 'unknown')
  assert.equal(array.scan, 'failed')
  assert.ok(array.ports.every(port => !port.current && port.link === 'unknown'))
  assert.ok(array.controllers.every(ctrl => !ctrl.collected && !ctrl.mapped))
  assert.deepEqual(bridge.ports[0].learned, [p.currentMac, p.neighborMac])
  assert.deepEqual(bridge.ports[0].lldp, [{ chassis: p.neighborMac, port: p.currentMac }])
  assert.doesNotMatch(JSON.stringify(result), /02AA|secret|invalid/i)
})

test('多请求回执独立，只有执行阶段计数和匿名端口，停止后未确认的清理不推断成功', () => {
  const data = inventory()
  const socket = 'private-host-id/private-port-1'
  const log = { label: secret, device: secret, stopped: true, message: secret, events: [
    { stage: 'request', message: secret }, { stage: 'upload', done: 0, total: 2 },
    { stage: 'upload', done: 2, total: 2 }, { stage: 'listen', done: 4, total: 4 },
    { stage: 'match', socket, done: 0, total: 1, message: secret },
    { stage: 'cleanup', cleanup: 'verified' }, { stage: 'request' },
    { stage: 'interrupted' }, { stage: 'cleanup', done: 1, total: 1, message: 'verified' },
  ] }
  const report = () => JSON.parse(probeDiagnostics({ ...data, log })).progress
  const [first, last] = report().requests
  assert.equal(first.cleanup, 'verified')
  assert.deepEqual(first.stages.upload, { events: 2, done: 2, total: 2 })
  assert.deepEqual(first.stages.match, { events: 1, referencedPorts: ['H1/P1'], done: 0, total: 1 })
  assert.equal(last.cleanup, null)
  log.events.push({ stage: 'receipt', cleanup: 'unconfirmed' })
  assert.equal(report().requests[1].cleanup, 'unconfirmed')
  assert.doesNotMatch(JSON.stringify(report()), /private|secret|192\.0\./)
})

test('未知枚举、远端报错、命令回显和伪装成版本的 IP 都不复制', () => {
  const data = inventory()
  const a = endpoint(data.devices[0], 0)
  const log = { failures: secret, events: [
    { stage: '__proto__', message: secret }, { stage: secret }, { stage: 'error', message: secret, socket: secret },
    { stage: 'cleanup', cleanup: secret, done: secret, total: 1 },
  ] }
  const text = probeDiagnostics({ ...data, revision: secret, desktopVersion: '192.0.2.27', log,
    decisions: [{ a, reasonCode: secret, reason: secret, canSend: secret }],
    rows: [{ a, b: { deviceId: secret, portId: secret }, evidence: secret, reason: secret, status: secret }] })
  assert.doesNotMatch(text, /secret|private|192\.0\.|__proto__/)
  const report = JSON.parse(text)
  assert.equal(report.desktopVersion, null)
  assert.equal(report.revision, null)
  assert.equal(report.devices[0].ports[0].reasonCode, null)
  assert.equal(report.rows[0].b, null)
  assert.equal(report.progress.requests[0].cleanup, null)
})

test('按端口和控制器保留阶段、范围、计时与多命中回执，不复制设备名、网卡名、口令和报文', () => {
  const data = inventory()
  const events = [
    { stage: 'request', method: 'tcpdump' },
    { stage: 'prepare', code: 'coverage', expected: 4, listening: 2 },
    { stage: 'upload', controller: 'A', code: 'uploaded', arrayIndex: 2 },
    { stage: 'listen', controller: 'A', code: 'listening', receiverSocket: 'private-array-id/private-rx-1', receiver: secret },
    { stage: 'send', code: 'sent', socket: 'private-host-id/private-port-1', frames: 3 },
    { stage: 'match', code: 'multiple', socket: 'private-host-id/private-port-1', hitPorts: 2 },
    { stage: 'cleanup', code: 'cleaned', controller: 'A' },
    { stage: 'cleanup', code: 'unconfirmed', controller: 'B', cleanup: 'unconfirmed' },
    { stage: 'cleanup', code: secret, controller: secret },
    { stage: 'match', code: 'hit', controller: secret, receiverSocket: secret, frames: secret, hitPorts: secret },
  ].map((event, i) => ({ ...event, elapsedMs: i * 100, message: secret, password: 'fake-credential' }))
  data.rows[0].source = 'arp'
  const text = probeDiagnostics({ ...data, log: { events } })
  assert.doesNotMatch(text, /secret|private|192\.0\.|fake-credential|eno17|eth17/)
  const report = JSON.parse(text)
  assert.equal(report.rows[0].source, 'arp')
  const [{ method, receipts, cleanup }] = report.progress.requests
  assert.equal(method, 'tcpdump')
  assert.equal(cleanup, 'unconfirmed')
  assert.deepEqual(receipts.map(r => r.code), ['coverage', 'uploaded', 'listening', 'sent', 'multiple', 'cleaned', 'unconfirmed', 'hit'])
  assert.deepEqual([receipts[0].expected, receipts[0].listening], [4, 2])
  assert.equal(receipts[2].port, 'A1/P1')
  assert.equal(receipts[3].source, 'H1/P1')
  assert.equal(receipts[3].frames, 3)
  assert.equal(receipts[4].hitPorts, 2)
  assert.equal(receipts[6].controller, 'B')
  assert.equal(receipts[6].elapsedMs, 700)
  assert.equal(receipts[7].controller, undefined)
})
