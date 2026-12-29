import { socketKey } from './manual-wiring.js'
import { physicalMac } from './switch-discovery.js'
import { portState } from './dorado-editor.js'
import { pendingArrayPorts, stateLink, validNicMapping } from './dorado-discovery.js'

// Clipboard output is a projection, not a scrubbed copy. In particular, names,
// IDs, evidence, skip reasons and event messages can all contain remote text.
const reasonCodes = new Set([
  'failed', 'stale', 'down', 'empty', 'unknown', 'manual', 'switch', 'controller', 'mapping', 'listen',
  'virtual', 'logical', 'lldp', 'bound', 'name', 'conflict', 'identified', 'bond', 'mac',
  'send', 'pending', 'protected', 'no-array',
])
const stages = new Set([
  'request', 'inventory', 'collect', 'classify', 'baseline', 'prepare', 'upload', 'listen',
  'send', 'match', 'verify', 'cleanup', 'receipt', 'warning', 'error', 'interrupted', 'cancelled', 'done',
])
const receiptCodes = new Set(['coverage', 'uploading', 'uploaded', 'listening', 'sending', 'sent', 'hit',
  'skipped', 'cleaned', 'unconfirmed', 'zero', 'multiple', 'unique'])
const cleanupStates = ['verified', 'unconfirmed', 'not-started']
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null
const flag = value => typeof value === 'boolean' ? value : null

// Progress counters restart for each request (one per host). Keep each
// receipt with its own request, including late receipts after cancellation.
function progressSummary(log, sockets) {
  if (!log) return null
  const requests = []
  let request
  for (const event of log.events || []) {
    if (!stages.has(event.stage)) continue
    if (!request || event.stage === 'request') {
      request = { stages: {}, cleanup: null, receipts: [] }
      if (['counter', 'tcpdump'].includes(event.method)) request.method = event.method
      requests.push(request)
    }
    const stage = request.stages[event.stage] ??= { events: 0 }
    stage.events++
    const port = sockets.get(event.socket)
    if (receiptCodes.has(event.code)) {
      const receipt = { stage: event.stage, code: event.code, source: port || null, elapsedMs: count(event.elapsedMs) }
      if (['A', 'B', 'C', 'D'].includes(event.controller)) receipt.controller = event.controller
      const receiver = sockets.get(event.receiverSocket)
      if (receiver) {
        receipt.array = receiver.split('/')[0]
        receipt.port = receiver
      } else if (count(event.arrayIndex) > 0) {
        receipt.arrayIndex = event.arrayIndex
        if (count(event.portIndex) > 0) receipt.portIndex = event.portIndex
      }
      for (const key of ['frames', 'hitPorts', 'expected', 'listening']) {
        if (count(event[key]) !== null) receipt[key] = event[key]
      }
      request.receipts.push(receipt)
    }
    if (port) {
      stage.referencedPorts ??= []
      if (!stage.referencedPorts.includes(port)) stage.referencedPorts.push(port)
    }
    if (count(event.done) !== null && count(event.total) > 0 && event.done <= event.total) {
      stage.done = event.done
      stage.total = event.total
    }
    if (['cleanup', 'receipt'].includes(event.stage) && cleanupStates.includes(event.cleanup)) {
      request.cleanup = event.cleanup
    }
  }
  return { active: flag(log.active), stopped: flag(log.stopped), failures: count(log.failures), requests }
}

function controllers(scan, ports) {
  const summaries = []
  for (const id of ['A', 'B', 'C', 'D']) {
    const observed = ports.filter(p => p.controller === id)
    const bound = scan?.profiles?.some(p => p.controller === id) || false
    const reported = scan?.controllers?.includes(id) || false
    if (!observed.length && !bound && !reported) continue
    summaries.push({
      id, bound, collected: reported && !scan.failedAt,
      ports: observed.length, up: observed.filter(p => p.link === 'up').length,
      mapped: observed.filter(p => p.current && p.nic && p.reasonCode !== 'pending').length,
      unplaced: observed.filter(p => p.reasonCode === 'pending').length,
    })
  }
  return summaries
}

export function probeDiagnostics({
  devices = [], links = [], rows = [], revision, log, mixed, mapped, eligible = [], decisions = [], desktopVersion,
} = {}) {
  const sockets = new Map()
  const macs = new Map()
  // New namespace for each copy. Only equality inside one report matters.
  function mac(value) {
    const key = physicalMac(value)
    if (!key) return undefined
    if (!macs.has(key)) macs.set(key, 'M' + (macs.size + 1))
    return macs.get(key)
  }
  const byPort = new Map(decisions.filter(d => d.a).map(d => [socketKey(d.a), d]))
  const candidates = new Set(eligible.filter(r => r.a).map(r => socketKey(r.a)))
  const numbers = { host: 0, switch: 0, array: 0, unknown: 0 }
  const inventory = devices.map(device => {
    const kind = ['host', 'array', 'switch'].includes(device.kind) ? device.kind : 'unknown'
    numbers[kind]++
    const id = kind[0].toUpperCase() + numbers[kind]
    const scan = device.hostDiscovery || device.discovery || device.switchDiscovery
    // Unplaced sockets have no wire ID. Give them a report ID only.
    const pending = pendingArrayPorts(device).map(observed => ({
      observed: { ...observed, collectedAt: scan.collectedAt },
    }))
    const ports = [...device.ports, ...pending].map((p, i) => {
      const key = p.id && socketKey({ deviceId: device.id, portId: p.id })
      const alias = id + '/P' + (i + 1)
      if (key) sockets.set(key, alias)
      const decision = key ? byPort.get(key) : { reasonCode: 'pending', canSend: false, canListen: false }
      const obs = p.hostObserved || p.observed || p.switchObserved
      const current = !!scan?.collectedAt && !scan.failedAt && obs?.collectedAt === scan.collectedAt
      const state = portState(device, p)
      const lldp = obs?.lldpNeighbor ? [obs.lldpNeighbor] : obs?.neighbors || []
      const learned = (p.switchObserved?.macs || []).map(mac).filter(Boolean)
      const controller = /^([A-D])\d+-\d+$/.exec(p.observed?.slotPort)?.[1]
      return {
        id: alias, controller, current, state, link: stateLink(state),
        nic: !!(p.observed?.nic || p.hostObserved?.name), bond: !!obs?.bond,
        ...(validNicMapping(obs?.nicMapping, obs?.nic) && { nicMapping: obs.nicMapping }),
        mac: mac(obs?.mac), manualMac: mac(p.peerMac), currentMac: mac(obs?.currentMac),
        permanentMac: mac(obs?.permanentMac), neighborMac: mac(obs?.neighborMac),
        ...(learned.length && { learned: [...new Set(learned)] }),
        ...(['multiple', 'incomplete'].includes(obs?.lldpIssue) && { lldpIssue: obs.lldpIssue }),
        ...(lldp.length && { lldp: lldp.map(n => ({ chassis: mac(n.chassisId), port: mac(n.portId) })) }),
        ...(obs?.lacp && { lacp: { actor: mac(obs.lacp.actorSystem), partner: mac(obs.lacp.partnerSystem) } }),
        eligible: candidates.has(key), preselected: flag(decision?.preselected), canSend: flag(decision?.canSend), canListen: flag(decision?.canListen),
        reasonCode: reasonCodes.has(decision?.reasonCode) ? decision.reasonCode : null,
      }
    })
    return {
      id, kind, scan: scan?.failedAt ? 'failed' : scan?.collectedAt ? 'collected' : 'missing',
      ...(scan?.portCoverageIncomplete && { portCoverageIncomplete: true }),
      ...(kind === 'array' ? { controllers: controllers(scan, ports), connections: scan?.profiles?.length || 0 }
        : { bound: !!scan?.profile }),
      ports,
    }
  })
  const ref = endpoint => endpoint && sockets.get(socketKey(endpoint)) || null
  return JSON.stringify({
    formatVersion: 1,
    desktopVersion: typeof desktopVersion === 'string' && /^\d+\.\d+\.\d+$/.test(desktopVersion) ? desktopVersion : null,
    revision: count(revision), mixed: flag(mixed), mapped: flag(mapped), devices: inventory,
    links: links.map(l => ({ a: ref(l.a), b: ref(l.b) })),
    rows: rows.map(r => ({
      a: ref(r.a), b: ref(r.b),
      status: ['matched', 'existing', 'candidate', 'conflict', 'unresolved'].includes(r.status) ? r.status : 'unknown',
      attempted: flag(r.attempted), confirmed: flag(r.confirmed), incomplete: flag(r.incomplete),
      source: ['lldp', 'lacp', 'arp', 'mac', 'counter', 'tcpdump', 'dual_marker'].includes(r.source) ? r.source : null,
    })),
    progress: progressSummary(log, sockets),
  }, null, 2)
}
