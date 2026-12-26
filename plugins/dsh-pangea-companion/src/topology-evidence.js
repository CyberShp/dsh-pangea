import { displayPortLink } from './dorado-editor.js'
import { endpointLabel, slotNames } from './manual-slots.js'
import { sameSocket, socketKey, wireNumber } from './manual-wiring.js'

export const wireLabels = { diff: '接线不符', down: '端口 Down', wait: '待核对', ok: '已核对' }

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
    } else if (row?.status === 'candidate') {
      reason = '仅有候选对端。' + reason
    }
    return { index, number: wireNumber(index), state, label: wireLabels[state],
      left, right, actual: failed.length ? null : actual, evidence: failed.length ? '' : row?.evidence, reason }
  })
}

export function networkHandoff(network, revision, index) {
  const { a, b } = network.links[index]
  return { mode: 'network_path', environmentId: 'network:' + network.id,
    wiring: { revision, key: [socketKey(a), socketKey(b)].sort().join('|') } }
}
