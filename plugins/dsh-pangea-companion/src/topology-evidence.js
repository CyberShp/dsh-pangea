import { displayPortLink } from './dorado-editor.js'
import { endpointLabel, slotNames } from './manual-slots.js'
import { sameSocket, socketKey, wireHistoryKey, wireNumber, wireRecord, wireStates } from './manual-wiring.js'

export const wireLabels = Object.fromEntries(Object.entries(wireStates).map(([key, value]) => [key, value.label]))

export function endpointIndex(devices) {
  const index = new Map()
  for (const device of devices) {
    const slots = slotNames(device)
    const scan = device.hostDiscovery || device.discovery || device.switchDiscovery
    for (const port of device.ports) {
      const end = { deviceId: device.id, portId: port.id }
      index.set(socketKey(end), {
        device, port, end, slot: slots.get(port.id),
        link: scan?.failedAt ? 'unknown' : displayPortLink(device, port),
        label: device.name + ' · ' + endpointLabel(port, slots.get(port.id)),
        failedAt: scan?.failedAt, collectedAt: scan?.collectedAt,
      })
    }
  }
  return index
}

// Replay only an observation tied to the exact saved pair and inventory.
// Never manufacture packets or eligibility from a cable drawn by a user.
export function withSavedProbes(rows, endpoints, draft, snapshot, excluded = []) {
  const saved = snapshot?.networks.find(n => n.id === draft.id)
  if (!saved || !snapshot.wire_history || saved.deviceIds.length !== draft.deviceIds.length ||
      !saved.deviceIds.every(id => draft.deviceIds.includes(id))) return rows
  const blocked = new Set(excluded.map(socketKey))
  const byHost = new Map()
  for (const line of draft.links) {
    const a = endpoints.get(socketKey(line.a)), b = endpoints.get(socketKey(line.b))
    const [host, array] = a?.device.kind === 'host' ? [a, b] : [b, a]
    if (host?.device.kind !== 'host' || array?.device.kind !== 'array' ||
        host.link !== 'up' || array.link !== 'up' || !array.port.observed?.nic ||
        array.port.observed.bond || array.port.observed.lacp) continue
    const record = snapshot.wire_history[wireHistoryKey(draft.id, line)]
    if (!record?.checked_at || record.strength !== 'observed' || record.stale ||
        record.revision !== snapshot.revision || (record.source !== 'tcpdump' &&
          !(record.source === 'dual_marker' && record.directInferred === true))) continue
    byHost.set(socketKey(host.end), { target: array.end, record })
  }
  for (const row of rows) {
    if (row.attempted || row.status === 'conflict') blocked.add(socketKey(row.a))
    if (row.b && row.source !== 'arp') blocked.add(socketKey(row.b))
  }
  return rows.map(row => {
    const key = socketKey(row.a)
    const prior = byHost.get(key)
    if (!prior || !row.canProbe || blocked.has(key) || blocked.has(socketKey(prior.target)) ||
        (row.b && !sameSocket(row.b, prior.target)) || (row.status !== 'unresolved' && row.source !== 'arp')) return row
    const { target, record } = prior
    const { label, detail } = wireRecord(record)
    return { ...row, status: 'matched', b: target, source: record.source, restored: true,
      directInferred: !!record.directInferred, evidence: label + ' · ' + detail,
      reason: record.directInferred ? '上次双标记和两端 MAC 核对一致，推定直连。' : '上次抓包唯一命中该端口。' }
  })
}

// Compare the plan against independent observations. In the assignment dialog
// a row can be "existing" even when it has no new peer evidence.
export function assessWires(links, endpoints, observations) {
  const sources = new Map(), claims = new Map()
  for (const row of observations) {
    sources.set(socketKey(row.a), row)
    if (row.status === 'matched' && row.b) claims.set(socketKey(row.b), row)
  }
  const info = ref => endpoints.get(socketKey(ref))
  return links.map(({ a, b }, index) => {
    const direct = sources.get(socketKey(a)) || sources.get(socketKey(b))
    const inverse = claims.get(socketKey(a)) || claims.get(socketKey(b))
    const row = direct?.status === 'matched' ? direct : inverse || direct
    // Keep the common port on the left when the discrepancy is discovered in reverse.
    const reverse = row === inverse && row !== direct
    const source = reverse ? row?.b : row?.a
    const [left, right] = sameSocket(source, b) ? [info(b), info(a)] : [info(a), info(b)]
    const match = row?.status === 'matched' && row.b
    const actual = match && info(reverse ? row.a : row.b)
    const down = [left, right].filter(x => x.link === 'down')
    const failed = [left, right].filter(x => x.failedAt)
    let state = 'wait', reason = row?.reason || '没有可确认对端的邻居或探测记录。'
    if (down.length) {
      state = 'down'
      reason = down.map(x => x.label).join('、') + ' 为 Down，请检查对应模块与接线。'
    } else if (failed.length) {
      reason = failed.map(x => x.device.name).join('、') + ' 最近采集失败，请重新采集。'
    } else if (actual && !sameSocket(actual.end, right.end)) {
      state = 'diff'
      reason = '实测对端与登记不符，原接线保持不变。'
    } else if (actual && left.link === 'up' && right.link === 'up') {
      state = 'ok'
      reason = '识别结果与登记一致。'
    } else if (actual) {
      reason = '对端相符，仍有端口的 Link 未确认。'
    } else if (row?.status === 'conflict') {
      state = 'conflict'
      reason = row.reason || '对端识别结果冲突，请核对接线。'
    } else if (row?.status === 'candidate') {
      reason = '仅有候选对端。' + reason
    }
    const inferred = state === 'ok' && row?.directInferred
    if (inferred || (row?.restored && state === 'ok')) reason = row.reason
    return { index, number: wireNumber(index), state, label: inferred ? '已识别（推定直连）' : wireLabels[state],
      manual: state === 'wait' && !failed.length && (!row || (row.status === 'unresolved' && !row.attempted && !row.source)),
      left, right, actual: failed.length ? null : actual, evidence: failed.length ? '' : row?.evidence, reason }
  })
}

export function networkHandoff(network, revision, index) {
  const { a, b } = network.links[index]
  return { mode: 'network_path', environmentId: 'network:' + network.id,
    wiring: { revision, key: [socketKey(a), socketKey(b)].sort().join('|') } }
}
