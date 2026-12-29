import { topologyRows } from './topology-map.js'

const stableKey = (...parts) => parts.map(encodeURIComponent).join('|')
const rank = { host: 0, switch: 1, array: 2 }
const compareDevice = (a, b) => rank[a.kind] - rank[b.kind] || a.id.localeCompare(b.id, 'en')

// The physical map already knows which controller owns each socket. Reuse its
// registered pairs only. Inferred paths and extra observation routes must never
// become additional cables. Do not export the cyclic layout graph to the UI.
function endpoint({ bank, wired, ...point }) {
  return point
}

export function buildBundles(devices, links, statuses = []) {
  const { bundles, missing } = topologyRows(devices, links)
  const byIndex = new Map()
  statuses.forEach((item, i) => { if (item) byIndex.set(item.index ?? i, item) })
  const groups = bundles.map(bundle => {
    const first = bundle.lines[0]
    const flip = compareDevice(first.left.device, first.right.device) > 0
    const [a, b] = flip ? [first.right, first.left] : [first.left, first.right]
    const from = a.device, to = b.device
    const fromController = a.bank.controller, toController = b.bank.controller
    const key = stableKey(from.id, fromController, to.id, toController)
    let down = 0, abnormal = 0
    const lines = bundle.lines.map(item => {
      const left = endpoint(flip ? item.right : item.left)
      const right = endpoint(flip ? item.left : item.right)
      const index = item.index
      const status = byIndex.get(index)
      // A cable may have two down LEDs AND a conflicting observation. Count
      // each affected cable just once. Unknown Link alone is not Link Down.
      const offline = left.link === 'down' || right.link === 'down'
      const issue = !!(offline || left.failedAt || right.failedAt || left.stale || right.stale ||
        status?.physicalConflict || status?.state === 'diff' || status?.state === 'conflict')
      if (offline) down++
      if (issue) abnormal++
      const key = stableKey(left.device.id, left.port.id, right.device.id, right.port.id)
      return { key, index, left, right, status, down: offline, abnormal: issue }
    })
    return { key, from, to, fromController, toController, lines, down, abnormal }
  })
  groups.sort((a, b) => compareDevice(a.from, b.from) || compareDevice(a.to, b.to) || a.key.localeCompare(b.key, 'en'))
  return { groups, missing }
}
