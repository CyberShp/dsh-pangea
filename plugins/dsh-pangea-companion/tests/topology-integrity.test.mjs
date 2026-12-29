import assert from 'node:assert/strict'
import test from 'node:test'
import { assessWires, endpointIndex } from '../src/topology-evidence.js'
import { mergeHost } from '../src/host-discovery.js'
import { mergeSwitch } from '../src/switch-discovery.js'
import { wiringImage } from '../src/network-review.js'
import { renderTopologyPorts } from '../src/topology-ports.js'
import { topologyRows } from '../src/topology-map.js'

const a = { deviceId: 'h', portId: 'p' }, b = { deviceId: 's', portId: 'p' }
const line = { a, b, label: '数据线', note: '保留备注' }
const matched = { a, b, status: 'matched', evidence: 'LLDP' }
const host = { kind: 'host', id: 'h', name: 'Host', ports: [{ id: 'p', name: 'eth0', link: 'up' }] }
const sw = { kind: 'switch', id: 's', name: 'Leaf', ports: [{ id: 'p', name: '25GE1/0/1', link: 'down' }] }
const profile = { id: 'profile', ip: '192.0.2.4' }
const first = '2026-12-01T01:00:00Z', next = '2026-12-01T02:00:00Z'

test('缺少一端或两端时保留原始引用和线号，可定位剩余端，不创造新插口或旧对端', () => {
  for (const ends of [{ a, b }, { a: b, b: a }]) for (const devices of [[host], [sw], []]) {
    const links = [{ ...line, ...ends }]
    const original = structuredClone(links)
    const endpoints = endpointIndex(devices)
    const [item] = assessWires(links, endpoints, [matched])
    assert.equal(item.missing, true)
    assert.equal(item.state, 'conflict')
    assert.equal(item.number, '01')
    assert.equal(item.manual, false)
    assert.equal(item.actual, null)
    assert.equal(item.evidence, '')
    assert.deepEqual(new Set([item.left.end, item.right.end]), new Set([a, b]))
    assert.equal(item.right.link, 'unknown')
    assert.ok(item.right.missing)
    if (devices.length) {
      assert.equal(item.left.device.id, devices[0].id)
      assert.equal(item.left.link, devices[0].ports[0].link)
    } else assert.ok(item.left.missing)
    const view = topologyRows(devices, links, [item])
    assert.deepEqual(view.missing, [0])
    assert.deepEqual(view.bundles, [])
    assert.deepEqual(view.overlays, [])
    const svg = wiringImage('test', devices, links)
    assert.match(svg, /01 号线 · 端口缺失/)
    assert.match(svg, /保留备注/)
    assert.deepEqual(links, original)
    assert.equal(endpoints.size, devices.length)
  }
})

test('缺失口不能通过规格补位重获接线，端口详情可回到原始接线但禁止改接缺口', () => {
  const endpoints = endpointIndex([host, { ...sw, ports: [{ ...sw.ports[0], displayOnly: true }] }])
  assert.equal(endpoints.size, 1)
  const statuses = assessWires([line], endpoints)
  const actions = []
  let index
  const h = (tag, props, ...children) => {
    const text = children.flat(Infinity).filter(Boolean).join('')
    if (tag === 'button') actions.push({ text, ...props })
    return text
  }
  const body = renderTopologyPorts(h, { device: host, inspector: { id: host.id, editing: true }, endpoints,
    statuses, active: statuses[0], onEditWire: () => assert.fail(), onSelect: i => { index = i } })
  assert.match(body, /端口缺失/)
  assert.doesNotMatch(body, /应用到草稿|编辑对端/)
  actions.find(button => button.text === '定位 #01').onClick()
  assert.equal(index, 0)
})

test('断链只属于实际端点，另一端的错接证据仍以同一线号独立展示', () => {
  const other = { deviceId: 's', portId: 'other' }
  const devices = [host, { ...sw, ports: [...sw.ports, { id: 'other', name: '25GE1/0/2', link: 'up' }] }]
  const endpoints = endpointIndex(devices)
  for (const plan of [{ a, b }, { a: b, b: a }]) {
    const [item] = assessWires([plan], endpoints, [{ ...matched, b: other }])
    assert.deepEqual([item.left.link, item.right.link, item.actual.link], ['up', 'down', 'up'])
    assert.equal(item.state, 'down')
    assert.equal(item.physicalConflict, true)
    assert.match(item.reason, /Down.*实测对端与登记不符/)
    const view = topologyRows(devices, [plan], [item])
    assert.deepEqual(view.bundles.flatMap(group => group.lines.map(l => l.index)), [0])
    assert.deepEqual(view.overlays.flatMap(group => group.lines.map(l => l.index)), [0])
  }
})

test('实测口已删除、漏采、采集失败或仅有旧记录时，不将旧端点画为新的实测对端', () => {
  const actual = { deviceId: 'other', portId: 'o' }
  const up = { ...sw, ports: [{ ...sw.ports[0], link: 'up' }] }
  for (const mode of ['deleted', 'older', 'failed', 'stale']) {
    const device = { kind: 'switch', id: actual.deviceId, name: '旧交换机',
      switchDiscovery: { collectedAt: next, failedAt: mode === 'failed' ? next : undefined },
      ports: mode === 'deleted' ? [] : [{ name: 'P', id: 'o', link: 'up',
        switchObserved: { collectedAt: mode === 'older' ? first : next, link: 'up' } }] }
    const endpoints = endpointIndex([host, up, device])
    for (const facts of [{ a, b: actual }, { a: actual, b: a }]) {
      const [item] = assessWires([line], endpoints, [{ ...matched, ...facts, stale: mode === 'stale' }])
      assert.equal(item.state, 'wait')
      assert.equal(item.actual, null)
      assert.equal(item.evidence, '')
      assert.equal(item.manual, false)
    }
  }
})

test('重命名保留端口身份，换卡同名保留原登记并熄灭旧灯，交换机漏采后仍可回到原端口', () => {
  const read = (device, name, permanentMac, collectedAt) => mergeHost(device, { collectedAt,
    interfaces: [{ name, permanentMac, kind: 'physical', link: 'up', ips: [] }] }, profile, () => 'new').device
  const initial = read(host, 'eth0', '02:00:00:00:00:01', first)
  const renamed = read(initial, 'eth9', '02:00:00:00:00:01', next)
  const replaced = read(initial, 'eth0', '02:00:00:00:00:02', next)
  const scan = (d, name, collectedAt) => mergeSwitch(d, { collectedAt, ports: [{ name, link: 'up' }] }, profile, () => 'extra').device
  const current = scan(sw, '25GE1/0/1', first)
  const missing = scan(current, '25GE1/0/2', next)
  const evaluate = (h, s) => assessWires([line], endpointIndex([h, s]), [matched])[0]
  const ok = evaluate(renamed, current)
  assert.equal(ok.state, 'ok')
  assert.match(ok.left.label, /eth9/)
  assert.deepEqual(ok.left.end, a)
  assert.equal(replaced.ports.length, 2)
  for (const [item, side] of [[evaluate(replaced, current), 'left'], [evaluate(renamed, missing), 'right']]) {
    assert.equal(item.state, 'wait')
    assert.equal(item.actual, null)
    assert.equal(item[side].link, 'unknown')
    assert.equal(item[side].stale, true)
    assert.equal(item[side].missing, undefined)
  }
  assert.equal(evaluate(renamed, scan(missing, '25GE1/0/1', next)).state, 'ok')
})
