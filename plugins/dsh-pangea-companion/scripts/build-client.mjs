import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(root, 'src', 'client.js')
const outputPath = path.join(root, 'lib', 'client.js')

// Shared ESM modules inlined into the browser bundle at the marker below.
// Each module becomes an IIFE so local names never collide with client.js.
const MARKER = '/* @inline-shared-modules */'
const SHARED = [
  ['__taskInbox', 'src/task-inbox.js'],
  ['__inputRecovery', 'src/input-recovery.js'],
  ['__processEvent', 'src/process-event.js'],
  ['__workbenchView', 'src/workbench-view.js'],
  ['__reportReader', 'src/report-reader.js'],
  ['__resultDrawers', 'src/result-drawers.js'],
  ['__workflowLayout', 'src/workflow-layout.js'],
  ['__taskPresentation', 'src/task-presentation.js'],
  ['__testToolPicker', 'src/test-tool-picker.js'],
  ['__sourceScopePicker', 'src/source-scope-picker.js'],
  ['__overviewFindings', 'src/overview-findings.js'],
  ['__caseReviewProjection', 'src/case-review-projection.js'],
  ['__repositorySettingsView', 'src/repository-settings-view.js'],
  ['__agentDiscovery', 'src/agent-discovery.js'],
  ['__agentModelSelection', 'src/agent-model-selection.js'],
  ['__verificationEvidence', 'src/verification-evidence.js'],
  ['__faultInjectionCandidates', 'src/fault-injection-candidates.js'],
  ['__verificationOperations', 'src/verification-operations.js'],
  ['__verificationRedaction', 'src/verification-redaction.js'],
  ['__verificationSceneData', 'src/verification-scene-data.js'],
  ['__verificationActivity', 'src/verification-activity.js'],
  ['__verificationMotion', 'src/verification-motion.js'],
  ['__verificationProcess', 'src/verification-process.js'],
  ['__verificationWorkspaceUi', 'src/verification-workspace-ui.js'],
  ['__executionDeskData', 'src/execution-desk-data.js'],
  ['__knowledgeNavigation', 'src/knowledge-navigation.js'],
  ['__knowledgeReading', 'src/knowledge-reading.js'],
  ['__knowledgeStyle', 'src/knowledge-style.js'],
  ['__knowledgeDiagnosis', 'src/knowledge-diagnosis.js'],
  ['__knowledgeStudioStyle', 'src/knowledge-studio-style.js'],
  ['__knowledgeDirectory', 'src/knowledge-directory.js'],
  ['__knowledgeRehearsal', 'src/knowledge-rehearsal.js'],
  ['__knowledgeImport', 'src/knowledge-import.js'],
  ['__knowledgeCodeHubView', 'src/knowledge-codehub-view.js'],
  ['__teamKnowledgeView', 'src/team-knowledge-view.js'],
  ['__verificationDeviceArt', 'src/verification-device-art.js'],
  ['__verificationTimeline', 'src/verification-timeline.js'],
  ['__injectionRequest', 'src/injection-request.js'],
  ['__buildPackagesView', 'src/build-packages-view.js'],
  ['__faultInjectionView', 'src/fault-injection-view.js'],
  ['__manualSlots', 'src/manual-slots.js'],
  ['__doradoCatalog', 'src/dorado-catalog.js'],
  ['__doradoPanel', 'src/dorado-panel.js'],
  ['__switchDiscovery', 'src/switch-discovery.js'],
  ['__switchDiscoveryView', 'src/switch-discovery-view.js'],
  ['__doradoDiscovery', 'src/dorado-discovery.js'],
  ['__doradoEditor', 'src/dorado-editor.js'],
  ['__doradoDiscoveryView', 'src/dorado-discovery-view.js'],
  ['__hostDiscovery', 'src/host-discovery.js'],
  ['__hostDiscoveryView', 'src/host-discovery-view.js'],
  ['__hostPanelStyle', 'src/host-panel-style.js'],
  ['__hostPanel', 'src/host-panel.js'],
  ['__hostLocate', 'src/host-locate.js'],
  ['__hostHardware', 'src/host-hardware.js'],
  ['__manualWiring', 'src/manual-wiring.js'],
  ['__deviceConnection', 'src/device-connection.js'],
  ['__manualDevices', 'src/manual-devices.js'],
  ['__verificationScene', 'src/verification-scene.js'],
  ['__verificationOutput', 'src/verification-output.js'],
  ['__verificationWorkPlan', 'src/verification-work-plan.js'],
  ['__verificationConsole', 'src/verification-console.js'],
  ['__verificationTabs', 'src/verification-tabs.js'],
  ['__injectionStyle', 'src/injection-style.js'],
  ['__injectionVersions', 'src/injection-versions.js'],
  ['__buildParameters', 'src/build-parameters.js'],
  ['__buildParameterForm', 'src/build-parameter-form.js'],
  ['__intranetBuildView', 'src/intranet-build-view.js'],
  ['__injectionTabs', 'src/injection-tabs.js'],
  ['__executionDesk', 'src/execution-desk.js'],
  ['__switchPeers', 'src/switch-peers.js'],
  ['__discoveryGraph', 'src/discovery-graph.js'],
  ['__discoveryGraphStyle', 'src/discovery-graph-style.js'],
  ['__probeInventory', 'src/probe-inventory.js'],
  ['__probeDiagnostics', 'src/probe-diagnostics.js'],
  ['__switchPeerView', 'src/switch-peer-view.js'],
  ['__switchPanel', 'src/switch-panel.js'],
  ['__rackFace', 'src/rack-face.js'],
  ['__manualBoard', 'src/manual-board.js'],
  ['__manualTopologyStyle', 'src/manual-topology-style.js'],
  ['__topologyEvidence', 'src/topology-evidence.js'],
  ['__networkReview', 'src/network-review.js'],
  ['__topologyMap', 'src/topology-map.js'],
  ['__topologyBundles', 'src/topology-bundles.js'],
  ['__topologyRoutes', 'src/topology-routes.js'],
  ['__topologyZones', 'src/topology-zones.js'],
  ['__topologyMini', 'src/topology-mini.js'],
  ['__topologyCanvas', 'src/topology-canvas.js'],
  ['__topologyOverview', 'src/topology-overview.js'],
  ['__topologyPorts', 'src/topology-ports.js'],
  ['__topologyStudioStyle', 'src/topology-studio-style.js'],
  ['__topologyStudio', 'src/topology-studio.js'],
  ['__environmentProcess', 'src/environment-process.js'],
  ['__manualTopologyView', 'src/manual-topology-view.js'],
  ['__verificationPaths', 'src/verification-paths.js'],
  ['__verificationMap', 'src/verification-map.js'],
  ['__verificationNetworksView', 'src/verification-networks-view.js'],
  ['__caseVerificationUi', 'src/case-verification-ui.js'],
  ['__liveVerificationView', 'src/live-verification-view.js'],
  ['__riskIncrementalInsights', 'src/risk-and-incremental-insights.js'],
  ['__reviewPresentation', 'src/review-presentation.js'],
  ['__runInsights', 'src/run-insights.js'],
  ['__behaviorCoverage', 'src/behavior-coverage.js'],
  ['__caseEvidence', 'src/case-evidence.js'],
  ['__coordinationStyle','src/coordination-style.js'],
  ['__analysisStyle', 'src/analysis-style.js'],
  ['__sessionStyle', 'src/session-style.js'],
  ['__runCoordination', 'src/run-coordination.js'],
  ['__sessionReading', 'src/session-reading.js'],
  ['__executionTimelineView', 'src/execution-timeline-view.js'],
  ['__flowNormalize', 'src/flow-normalize.js'],
  ['__moduleOverview', 'src/module-overview.js'],
  ['__diagramContract', 'src/diagram-contract.js'],
  ['__flowLayout', 'src/flow-graph/layout.js'],
  ['__flowRender', 'src/flow-graph/render.js'],
]

export function inlineModule(name, code, modules) {
  const exported = []
  let body = code.replace(/\r\n/g, '\n')
  body = body.replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)'\s*;?$/gm, (_, names, from) => {
    const target = modules.find(([, file]) => path.basename(file) === path.basename(from))
    if (!target) throw new Error(`${name}: cannot inline import from ${from}`)
    return `const {${names}} = ${target[0]}`
  })
  body = body.replace(/^export\s+\{([^}]*)\}\s*;?$/gm, (_, names) => {
    exported.push(...names.split(',').map(item => item.trim()).filter(Boolean))
    return ''
  })
  body = body.replace(/^export\s+(?:async\s+)?(function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm, (match, kind, id) => {
    exported.push(id)
    return match.replace(/^export\s+/, '')
  })
  if (/^\s*(import|export)\s/m.test(body)) throw new Error(`${name}: unsupported import/export syntax`)
  const unique = [...new Set(exported)]
  return `const ${name} = (() => {\n${body}\nreturn { ${unique.join(', ')} }\n})()\n`
}

export async function buildClient() {
  const source = await readFile(sourcePath, 'utf8')
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const marker = source.indexOf(MARKER)
  if (marker < 0) throw new Error(`src/client.js is missing ${MARKER}`)
  const blocks = []
  for (const [name, file] of SHARED) blocks.push(inlineModule(name, await readFile(path.join(root, file), 'utf8'), SHARED))
  const lineStart = source.lastIndexOf('\n', marker) + 1
  const indent = source.slice(lineStart, marker)
  const inlined = blocks.join('\n').split('\n').map(line => line ? indent + line : line).join(eol).trimStart()
  const output = source.slice(0, marker) + inlined + source.slice(marker + MARKER.length)
  await mkdir(path.join(root, 'lib'), { recursive: true })
  await writeFile(outputPath, output, 'utf8')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildClient()
