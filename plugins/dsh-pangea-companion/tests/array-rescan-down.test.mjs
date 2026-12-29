import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { doradoDevice } from '../src/dorado-catalog.js'
import { createManualDevices } from '../src/manual-devices.js'
import { collectDorado } from '../src/execution/dorado-collect.js'
import { endpointAlias } from '../src/execution/environment.js'
import { ManualTopologyStore, topologySnapshot } from '../src/execution/manual-topology.js'

const indices = [0, 1, 2, 3]
const down = { A: [1, 2, 3], B: [1, 3] }
const name = i => 'eth-s' + (i + 4)
const portId = i => '0x10' + i
const mac = i => '02:00:00:00:01:0' + i
const wireCopy = data => JSON.parse(JSON.stringify(data))

// Each controller legitimately reuses PortIds and Linux interface names.
// Simulate the SSH boundary only. The collector, JSON transport, editor and
// topology storage all handle real rows, including missing trailing cells.
function fixture({ legacy, dual, sysfs, omitSpeed }) {
  const records = (dual ? ['A', 'B'] : ['A']).map((ctrl, i) => ({
    id: ctrl, name: ctrl, array: { ip: '192.0.2.' + (i + 1), username: 'reader', port: 22, has_password: true },
  }))
  const owner = alias => records.find(row => endpointAlias(row.id, 'array') === alias)
  const ssh = {
    async resolve(alias) {
      const { ip, username, port } = owner(alias).array
      return { host: ip, user: username, port }
    },
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    async exec(alias, command) {
      const record = owner(alias)
      const ctrl = record.id
      if (command.includes('/proc/osp/bsp')) return { success: true, stdout: 'Slot ID is ' + records.indexOf(record) }
      if (command === 'anytest intfboardallinfo') return { success: true, stdout: 'BoardID: 1\nModel: 4×25G' }
      if (command === 'anytest sysshowport') {
        const rows = indices.map(i => {
          const offline = down[ctrl].includes(i)
          const fields = [portId(i), 'NIC', ctrl + '1-' + i, name(i), offline ? 'LINK_DOWN' : 'LINK_UP']
          if (!offline || !omitSpeed) fields.push(offline ? '' : '25G')
          return fields.join('\t')
        })
        return { success: true, stdout: ['PortId\tCARD\tSlot-Port\tName\tLink_Status\tSpeed', ...rows].join('\r\n') }
      }
      if (command.includes('anytest show port') && command.includes('/sys/class/net')) {
        const rows = ['ARRAY_PORT_ERROR\t127']
        if (sysfs) rows.push('ARRAY_NETDEV_LIST', ...indices.map(i =>
          ['ARRAY_NETDEV', name(i), mac(i), '-', 'none'].join('\t')))
        else if (ctrl === 'A') rows.push(...indices.map(i => ['ARRAY_IFCONFIG', name(i), mac(i)].join('\t')))
        return { success: true, stdout: rows.join('\n') }
      }
      return { success: false }
    },
  }
  const device = { id: 'd', kind: 'array', name: 'Dorado', ...doradoDevice('5000-v6-nvme'),
    address: records[0].array.ip, connectionIds: records.map(row => row.id) }
  const devices = [device], networks = []
  if (legacy) {
    device.ports = down.A.map(i => ({ id: 'old' + i, name: 'A.IOM1.P' + i, link: 'unknown' }))
    devices.push({ id: 'h', name: 'Linux', kind: 'host',
      ports: down.A.map(i => ({ id: 'p' + i, name: 'eth' + i, link: 'down' })) })
    networks.push({ id: 'n', name: '原组网', deviceIds: ['h', 'd'], links: down.A.map(i => ({
      a: { deviceId: 'h', portId: 'p' + i }, b: { deviceId: 'd', portId: 'old' + i }, note: '保留接线 ' + i,
    })) })
  }
  return { records, ssh, initial: topologySnapshot({ revision: 0, devices, networks }) }
}

async function rescan(t, options) {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const window = new Window({ url: 'http://localhost/' })
  const { document } = window
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.close() })

  const { records, ssh, initial } = fixture(options)
  const dir = await mkdtemp(join(tmpdir(), 'pangea-rescan-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new ManualTopologyStore(join(dir, 'devices.json'))
  let snapshot = await store.save(initial)
  const captures = []
  const request = async (_url, { body, signal }) => {
    if (!body) return { environments: records }
    const input = JSON.parse(body)
    assert.equal(input.action, 'collect_dorado')
    const result = await collectDorado({ ssh, signal, profiles: input.profiles,
      environments: { list: async () => records },
      liveVerification: { acquireLocks: () => [], releaseLocks() {} } })
    captures.push(result.collectedAt)
    store.recordObservation(input, result)
    return wireCopy(result)
  }
  const Panel = createManualDevices(React, request)
  let pending
  const render = () => root.render(React.createElement(Panel, {
    active: true, devices: snapshot.devices, networks: snapshot.networks,
    onSave(devices) {
      pending = store.save(wireCopy({ ...snapshot, devices })).then(async () => {
        snapshot = await store.read()
        render()
      })
      return pending
    },
  }))
  const click = id => React.act(async () => {
    const scope = id === 'mt-device-edit' ? '[data-device-id="d"] ' : ''
    const button = document.querySelector(scope + '[data-testid="' + id + '"]')
    assert.equal(button?.disabled, false, id)
    button.click()
    if (id === 'mt-device-save') await pending
  })
  function visible() {
    for (const { id: ctrl } of records) {
      const rows = [...document.querySelectorAll('.md-down-list[aria-label^="' + ctrl + ' 控"] li')]
      assert.equal(rows.length, down[ctrl].length, ctrl + ' 控断链口数')
      if (document.querySelector('[data-testid="device-collect"]')) {
        const sockets = document.querySelectorAll('[data-slot="' + ctrl + '.IOM1"] .md-jack i')
        assert.deepEqual([...sockets].map(el => el.dataset.link),
          indices.map(i => down[ctrl].includes(i) ? 'down' : 'up'))
      }
      for (const i of down[ctrl]) {
        const row = rows.find(el => el.textContent.includes(ctrl + '1-' + i))
        assert.ok(row?.textContent.includes(ctrl + '.IOM1.P' + i), '物理位置 ' + ctrl + '1-' + i)
        assert.ok(row.textContent.includes(name(i)), row.textContent)
        if (document.querySelector('[data-testid="device-collect"]')) {
          assert.ok(row.textContent.includes('ID ' + portId(i)), row.textContent)
          assert.ok(row.textContent.includes('MAC ' + (options.sysfs || ctrl === 'A' ? mac(i) : '未取得')), row.textContent)
          if (!options.sysfs && ctrl === 'A') assert.match(row.textContent, /ifconfig，归属未核实/)
        }
      }
    }
  }
  await React.act(async () => render())
  await click('mt-device-edit')
  let firstIds
  for (let pass = 0; pass < 2; pass++) {
    if (pass) assert.match(document.querySelector('[data-testid="device-collect"]').textContent, /重新采集/)
    for (let i = 0; i <= pass; i++) {
      await click('device-collect')
      visible()
    }
    await click('mt-device-save')
    assert.equal(snapshot.revision, pass + 2, document.querySelector('[role=alert]')?.textContent)
    visible()
    assert.deepEqual(snapshot.networks, initial.networks)
    const array = snapshot.devices.find(d => d.id === 'd')
    assert.equal(array.discovery.collectedAt, captures.at(-1))
    assert.deepEqual(array.discovery.portReports, records.map(r =>
      ({ controller: r.id, read: 4, parsed: 4, invalid: 0, conflicts: 0 })))
    assert.equal(array.ports.length, records.length * 4)
    for (const { id: ctrl } of records) {
      const slot = array.slots.find(s => s.name === ctrl + '.IOM1')
      assert.equal(slot.portIds.length, 4)
      if (options.legacy) assert.deepEqual(slot.portIds.slice(1), ['old1', 'old2', 'old3'])
      for (const i of indices) {
        const { observed, link } = array.ports.find(p => p.id === slot.portIds[i])
        assert.equal(observed.slotPort, ctrl + '1-' + i)
        assert.equal(observed.portId, portId(i))
        assert.equal(observed.collectedAt, array.discovery.collectedAt)
        assert.equal(link, down[ctrl].includes(i) ? 'down' : 'up')
        assert.equal(observed.linkStatus, 'LINK_' + link.toUpperCase())
        if (options.sysfs) {
          assert.equal(observed.nic, name(i))
          assert.equal(observed.nicMapping, 'sysshowport')
          assert.equal(observed.mac, mac(i))
        } else {
          assert.equal(observed.reportedName, name(i))
          assert.equal(observed.ifconfigMac, ctrl === 'A' ? mac(i) : undefined)
          assert.equal(observed.nic, undefined)
          assert.equal(observed.mac, undefined)
        }
      }
    }
    const ids = array.ports.map(p => p.id)
    firstIds ??= ids
    assert.deepEqual(ids, firstIds)
    await click('mt-device-edit')
    visible()
  }
  assert.equal(captures.length, 3)
}

test('4×25G 断链行省略末尾速率列，连续重采并保存重开后仍显示 P1–P3', t =>
  rescan(t, { sysfs: true, omitSpeed: true }))

test('旧档案未分槽同名口首次归槽复用原 ID，保存和重采保留三条原接线', t =>
  rescan(t, { sysfs: true, legacy: true }))

test('双控同名口分别显示断链，缺少 sysfs 时展示回显 Name 且不冒充已核实网卡', t =>
  rescan(t, { dual: true, sysfs: false }))
