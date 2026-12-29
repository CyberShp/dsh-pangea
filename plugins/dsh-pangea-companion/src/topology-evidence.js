import { portState } from './dorado-editor.js'
import { stateLink } from './dorado-discovery.js'
import { endpointLabel, slotNames } from './manual-slots.js'
import { sameSocket, socketKey, wireHistoryKey, wireNumber, wireRecord, wireStates } from './manual-wiring.js'
import { probeEligible } from './switch-peers.js'

export const wireLabels = Object.fromEntries(Object.entries(wireStates).map(([key, value]) => [key, value.label]))

export function endpointIndex(devices) {
  const index = new Map()
  for (const device of devices) {
    const slots = slotNames(device)
    const scan = device.hostDiscovery || device.discovery || device.switchDiscovery
    for (const port of device.ports) {
      if (port.displayOnly) continue
      const end = { deviceId: device.id, portId: port.id }
      const state = portState(device, port)
      index.set(socketKey(end), {
        device, port, end, slot: slots.get(port.id),
        link: stateLink(state), stale: state === 'stale',
        label: device.name + ' · ' + endpointLabel(port, slots.get(port.id)),
        failedAt: scan?.failedAt, collectedAt: scan?.collectedAt,
      })
    }
  }
  return index
}

// A stale draft may still refer to a removed port. Preserve only its original
// identity for the line list. Never add a missing end to the socket index.
function missingEnd(end, names) {
  const device = { id: end.deviceId, name: names.get(end.deviceId) || end.deviceId }
  const port = { id: end.portId, name: '端口缺失（' + end.portId + '）' }
  return { end, device, port, missing: true, link: 'unknown', label: device.name + ' · ' + port.name }
}

// Replay only an observation tied to the exact measured pair and inventory.
// Never manufacture packets or eligibility from a cable drawn by a user.
export function withSavedProbes(rows, endpoints, draft, snapshot, excluded = []) {
  const saved = snapshot?.networks.find(n => n.id === draft.id)
  if (!saved || (!snapshot.wire_history && !snapshot.wire_peers) || saved.deviceIds.length !== draft.deviceIds.length ||
      !saved.deviceIds.every(id => draft.deviceIds.includes(id))) return rows
  const blocked = new Set(excluded.map(socketKey))
  const byHost = new Map()
  const planned = new Set(draft.links.flatMap(({ a, b }) => [socketKey(a), socketKey(b)]))
  const previous = new Map()
  for (const line of saved.links) {
    const record = snapshot.wire_history?.[wireHistoryKey(saved.id, line)]
    if (!record) continue
    const [a, b] = endpoints.get(socketKey(line.a))?.device.kind === 'host' ? [line.a, line.b] : [line.b, line.a]
    previous.set(socketKey(a), { ...record, target: b })
  }
  for (const [key, host] of endpoints) {
    if (host.device.kind !== 'host') continue
    const record = snapshot.wire_peers?.[saved.id + ':' + key] || previous.get(key)
    if (!record?.target || (!planned.has(key) && !planned.has(socketKey(record.target)))) continue
    const array = endpoints.get(socketKey(record.target))
    if (array?.device.kind !== 'array' ||
        host.link !== 'up' || array.link !== 'up' || !array.port.observed?.nic ||
        array.port.observed.bond || array.port.observed.lacp) continue
    if (!record.checked_at || record.strength !== 'observed' || record.stale ||
        record.revision !== snapshot.revision || (record.source !== 'tcpdump' &&
          !(record.source === 'dual_marker' && record.directInferred === true))) continue
    byHost.set(key, { target: array.end, record })
  }
  for (const row of rows) {
    if (row.attempted || (row.status === 'conflict' && !probeEligible(row))) blocked.add(socketKey(row.a))
    if (row.b && row.source !== 'arp') blocked.add(socketKey(row.b))
  }
  return rows.map(row => {
    const key = socketKey(row.a)
    const prior = byHost.get(key)
    // The inventory's ARP hint predates this capture. A fresh probe or
    // physical claim above still takes precedence over the saved result.
    if (!prior || !probeEligible(row) || blocked.has(key) || blocked.has(socketKey(prior.target)) ||
        (row.source !== 'arp' && (row.b || row.status !== 'unresolved'))) return row
    const { target, record } = prior
    const { label, detail } = wireRecord(record)
    return { ...row, status: 'matched', b: target, source: record.source, restored: true,
      directInferred: !!record.directInferred, evidence: label + ' · ' + detail,
      reason: record.directInferred ? '上次双标记和两端 MAC 核对一致，推定直连。' : '上次抓包唯一命中该端口。' }
  })
}

// Compare the plan against independent observations. In the assignment dialog
// a row can be "existing" even when it has no new peer evidence.
export function assessWires(links, endpoints, observations = []) {
  // Index facts at both ends. A missing reading on a host must not mask a
  // switch that has positively identified a different host port (or vice versa).
  const bySocket = new Map()
  const add = (ref, row) => {
    const key = socketKey(ref)
    if (!bySocket.has(key)) bySocket.set(key, [])
    bySocket.get(key).push(row)
  }
  for (const row of observations) {
    add(row.a, row)
    if (row.b && (row.status === 'matched' || row.physicalConflict)) add(row.b, row)
  }
  const info = ref => endpoints.get(socketKey(ref))
  let names
  return links.map(({ a, b }, index) => {
    const first = info(a), second = info(b)
    if (!first || !second) {
      names ??= new Map([...endpoints.values()].map(x => [x.device.id, x.device.name]))
      const left = first || second || missingEnd(a, names)
      const right = missingEnd(second ? a : b, names)
      return { index, number: wireNumber(index), state: 'conflict', label: '端口缺失', missing: true,
        manual: false, left, right, actual: null, evidence: '', physicalConflict: false,
        reason: '原接线已保留，请检查设备和端口清单，或删除这条接线后重新登记。' }
    }
    const ends = [socketKey(a), socketKey(b)].sort()
    const rows = [...new Set(ends.flatMap(key => bySocket.get(key) || []))]
    const matches = rows.filter(r => r.status === 'matched' && r.b)
    // Reciprocal observations of one pair agree. Different physical pairs
    // cannot be collapsed into a single proposed edit, even if one agrees.
    const ambiguous = new Set(matches.map(r => wireHistoryKey('', r))).size > 1
    const row = rows.find(r => r.physicalConflict) || matches[0] ||
      rows.find(r => r.status === 'conflict') || rows.find(r => r.status === 'candidate') || rows[0]
    const reverse = row && !sameSocket(row.a, a) && !sameSocket(row.a, b)
    const source = reverse ? row?.b : row?.a
    const [left, right] = sameSocket(source, b) ? [second, first] : [first, second]
    const down = [left, right].filter(x => x.link === 'down')
    const failed = [left, right].filter(x => x.failedAt)
    const observed = !ambiguous && row?.status === 'matched' && row.b
    const peer = observed && info(reverse ? row.a : row.b)
    const expired = observed && (!peer || peer.failedAt || peer.stale || left.stale || row.stale)
    const actual = !failed.length && peer && !expired && !row.physicalConflict ? peer : null
    const mismatch = actual && !sameSocket(actual.end, right.end)
    const physicalConflict = !failed.length && !!(ambiguous || mismatch || row?.physicalConflict)
    const evidence = ambiguous ? [...new Set(matches.map(r => r.evidence).filter(Boolean))].join(' / ') : row?.evidence
    let state = 'wait', reason = row?.reason || '没有可确认对端的邻居或探测记录。'
    if (down.length) {
      state = 'down'
      reason = down.map(x => x.label).join('、') + ' 为 Down，请检查对应模块与接线。'
      if (mismatch) reason += '实测对端与登记不符。'
      else if (physicalConflict) reason += '物理端口证据冲突。'
    } else if (failed.length) {
      reason = failed.map(x => x.device.name).join('、') + ' 最近采集失败，请重新采集。'
    } else if (ambiguous) {
      state = 'conflict'
      reason = '两端实测指向不同接线，请分别核对物理端口。'
    } else if (expired) {
      reason = '对端证据缺少当前端口记录，请重新采集。'
    } else if (mismatch) {
      state = 'diff'
      reason = '实测对端与登记不符，原接线保持不变。'
    } else if (actual && left.link === 'up' && right.link === 'up') {
      state = 'ok'
      reason = '识别结果与登记一致。'
    } else if (actual) {
      reason = '对端相符，仍有端口的 Link 未确认。'
    } else if (row?.status === 'conflict' || physicalConflict) {
      state = 'conflict'
      reason = row.reason || '对端识别结果冲突，请核对接线。'
    } else if (row?.status === 'candidate') {
      reason = '仅有候选对端。' + reason
    }
    const inferred = state === 'ok' && row?.directInferred
    if (inferred || (row?.restored && state === 'ok')) reason = row.reason
    return { index, number: wireNumber(index), state, label: inferred ? '已识别（推定直连）' : wireLabels[state],
      manual: state === 'wait' && !failed.length && (!row || (row.status === 'unresolved' && !row.attempted && !row.source)),
      left, right, actual, evidence: failed.length || expired ? '' : evidence, physicalConflict, reason }
  })
}

export function networkHandoff(network, revision, index) {
  const { a, b } = network.links[index]
  return { mode: 'network_path', environmentId: 'network:' + network.id,
    wiring: { revision, key: [socketKey(a), socketKey(b)].sort().join('|') } }
}
