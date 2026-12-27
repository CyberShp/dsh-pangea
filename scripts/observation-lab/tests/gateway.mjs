// This test imports a disposable Companion and opens only three loopback SSH connections.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'

const root = process.cwd()
assert.equal(process.env.OBS_LAB, root)
const load = rel => import(pathToFileURL(path.join(root, rel)))
const { Client } = createRequire(path.join(root, 'native.mjs'))('ssh2')
const { loadPangeaVerify, labGatewayTopology, labEnvironment } = await load('companion/src/pangea-verify-bridge.js')
const { LiveVerificationService } = await load('companion/src/live-verification.js')
const { liveVerificationRouteHandler } = await load('companion/src/index.js')
const driver = await loadPangeaVerify()
assert.equal(driver.root, process.env.PANGEA_VERIFY_ROOT)
assert.equal(typeof driver.mod.startGatewaySession, 'function')
assert.equal(typeof LiveVerificationService, 'function')
assert.equal(typeof liveVerificationRouteHandler, 'function')

const { startServers } = await load('ssh-lab.mjs')
const { startLink } = await load('loss-link.mjs')
const env = labEnvironment({ id: 'check', service_topology: 'host host2 array', host: {}, array: {} })
assert.throws(() => labGatewayTopology(env))
const servers = await startServers(root)
let link
try {
  link = await startLink(root, servers.ports)
  process.env.LAB_SSH_PASSWORD = servers.password
  for (const [id, port] of Object.entries(link.ports)) {
    process.env['LAB_' + id.toUpperCase() + '_PORT'] = String(port)
  }
  const { nodes } = labGatewayTopology(env)
  assert.deepEqual(Object.keys(nodes).sort(), ['array', 'host', 'host2'])
  assert(!JSON.stringify(nodes).includes(servers.password))
  process.env.LAB_HOST2_PORT = process.env.LAB_HOST_PORT
  assert.throws(() => labGatewayTopology(env))
  for (const [id, { ssh }] of Object.entries(nodes)) {
    assert.equal(ssh.ip, '127.0.0.1')
    assert.equal(ssh.port, link.ports[id])
    const client = new Client()
    try {
      const ready = once(client, 'ready')
      client.connect({ host: ssh.ip, port: ssh.port, username: ssh.username, password: ssh.password, readyTimeout: 10000 })
      await ready
      const output = await new Promise((resolve, reject) => {
        client.on('error', reject)
        client.exec('echo PANGEA_PREFLIGHT_OK', (error, stream) => {
          if (error) return reject(error)
          let text = ''
          stream.on('data', data => { text += data })
          stream.on('error', reject)
          stream.on('close', code => code === 0 ? resolve(text) : reject(Error('Preflight failed')))
        })
      })
      assert.match(output, /PANGEA_PREFLIGHT_OK/)
      assert(output.includes('SSH_DEV:mgmt0'))
    } finally {
      client.end()
    }
  }
  console.log('Companion imports and three independent simulated SSH preflights passed.')
} finally {
  delete process.env.LAB_SSH_PASSWORD
  try { await link?.close() } finally { await servers.close() }
}
