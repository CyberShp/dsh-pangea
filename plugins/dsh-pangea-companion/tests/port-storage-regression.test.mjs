import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { doradoDevice } from '../src/dorado-catalog.js'
import { arrayDisplayDevice, mergeDorado } from '../src/dorado-discovery.js'
import { scanSummary } from '../src/dorado-discovery-view.js'
import { arrayNicsCommand } from '../src/execution/array-nics.js'
import { collectDorado } from '../src/execution/dorado-collect.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'

const ip = '192.0.2.21'
const profiles = [{ id: 'array', ip }]
const p0 = '1 NIC A1-0 eth0 LINK_UP'
const p1 = '2 NIC A1-1 eth1 LINK_UP'

// Synthetic SSH output passes through the real collector, JSON round trip,
// inventory merge and on-disk validation on every refresh.
async function inventory(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'pangea-port-storage-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'topology.json')
  return async (counts, rows) => {
    const ssh = {
      resolve: async () => ({ host: ip, user: 'fixture', port: 22 }),
      createSession: () => ({ getClient: async () => ({}), close() {} }),
      async exec(_alias, command) {
        const stdout = command.startsWith(arrayNicsCommand)
          ? 'ARRAY_NETDEV_LIST\nARRAY_NETDEV\teth0\t02:00:00:00:11:00\t-\nARRAY_NETDEV\teth1\t02:00:00:00:11:01\t-'
          : {
            'head -n 16 /proc/osp/bsp': 'Slot ID is 0',
            'anytest intfboardallinfo': 'BoardID: 1\nModel: 4x25G\n' + counts,
            'anytest sysshowport': ['PortId CARD Slot-Port Name Link_Status', ...rows].join('\n'),
          }[command]
        return { success: !!stdout, stdout }
      },
    }
    const response = await collectDorado({ profiles, ssh,
      environments: { list: async () => [{ id: 'array', array: { ip, username: 'fixture', port: 22 } }] },
      liveVerification: { acquireLocks: () => [], releaseLocks() {} } })
    const payload = JSON.parse(JSON.stringify(response))
    const store = new ManualTopologyStore(file)
    const previous = await store.read()
    const draft = previous.devices[0] || { ...doradoDevice('5000-v6-nvme'), kind: 'array', name: 'Dorado', id: 'd' }
    const { device } = mergeDorado(draft, payload, profiles)
    await store.save({ ...previous, devices: [device] })
    const reopened = await new ManualTopologyStore(file).read()
    assert.equal(reopened.revision, previous.revision + 1)
    return { report: payload.reports[0], device, saved: reopened.devices[0] }
  }
}

test('在线端口冲突丢行后，覆盖缺口经 JSON 和设备库重开保留，完整重采才清除', async t => {
  const refresh = await inventory(t)
  const flags = ({ report, device, saved }) => [
    report.portCoverageIncomplete, device.discovery.portCoverageIncomplete, saved.discovery.portCoverageIncomplete,
  ]
  const partial = await refresh('PortCount: 4', [p0, p1, '3 NIC A1-1 eth2 LINK_DOWN'])
  assert.deepEqual(partial.saved.ports.map(p => p.observed.slotPort), ['A1-0'])
  assert.deepEqual(flags(partial), [true, true, true])
  assert.match(scanSummary(partial.saved), /端口采集不完整.*候选/)
  const complete = await refresh('PortCount: 4', [p0, p1, '- NIC A1-2 - EMPTY', '- NIC A1-3 - LINK_DOWN'])
  assert.deepEqual(flags(complete), [undefined, undefined, undefined])
  assert.doesNotMatch(scanSummary(complete.saved), /端口采集不完整/)
  assert.deepEqual(complete.saved.ports.map(p => p.observed.slotPort), ['A1-0', 'A1-1', 'A1-2', 'A1-3'])
  assert.equal(complete.saved.ports[0].id, partial.saved.ports[0].id)
})

test('卡件口数冲突经 JSON 和设备库重开后仍禁止按型号补位，重采一致后仅补显示位置', async t => {
  const refresh = await inventory(t)
  const card = d => d.slots.find(s => s.name === 'A.IOM1').observed
  const boards = ({ report, device, saved }) => [report.boards[0], card(device), card(saved)]
  const conflict = await refresh('PortCount: 4\nPort Num: 2', [p0])
  assert.deepEqual(boards(conflict).map(c => c.portCountConflict), [true, true, true])
  assert.equal(card(conflict.saved).model, '4x25G')
  assert.equal(card(conflict.saved).portCount, undefined)
  assert.deepEqual(arrayDisplayDevice(conflict.saved).ports.map(p => p.name), ['A.IOM1.P0'])
  const corrected = await refresh('PortCount: 4\nPort Num: 4', [p0])
  assert.deepEqual(boards(corrected).map(c => c.portCountConflict), [undefined, undefined, undefined])
  assert.equal(card(corrected.saved).portCount, 4)
  assert.equal(corrected.saved.ports.length, 1)
  assert.equal(corrected.saved.ports[0].id, conflict.saved.ports[0].id)
  const view = arrayDisplayDevice(corrected.saved)
  assert.deepEqual(view.ports.map(p => p.name), [0, 1, 2, 3].map(i => 'A.IOM1.P' + i))
  assert.ok(view.ports.slice(1).every(p => p.displayOnly))
})
