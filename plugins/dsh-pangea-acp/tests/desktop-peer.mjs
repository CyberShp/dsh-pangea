// Only synthetic profile fixtures. Reach the ACP handshake if a real child
// could read user state and still landed in the requested task directory.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'

const [cwd, id] = process.argv.slice(2)
const env = process.env
const home = join(dirname(cwd), 'private-用户')
assert.equal(process.cwd(), cwd)
assert.equal(env.HOME, home)
assert.equal(env.USERPROFILE, home)
assert.equal(env.APPDATA, join(home, 'roaming'))
assert.equal(env.LOCALAPPDATA, join(home, 'local'))
assert.equal(env.XDG_STATE_HOME, join(home, '.local', 'state'))
assert.equal(env.XDG_CACHE_HOME, join(cwd, 'cache'))
assert.equal(env.PATH.split(delimiter)[0], readFileSync(join(home, 'fixture-path'), 'utf8'))
assert.equal(env.HTTPS_PROXY, 'http://private-proxy')
assert.equal(readFileSync(join(env.XDG_DATA_HOME, 'fixture-auth'), 'utf8'), 'logged in')
assert.equal(readFileSync(join(env.XDG_CONFIG_HOME, 'fixture-model'), 'utf8'), 'fixture/test')
assert.equal(env.GIT_SSH_COMMAND, 'isolated-ssh')
assert.equal(env.GIT_CONFIG_GLOBAL, '')
assert.equal(env.PANGEA_DATA_ROOT, join(cwd, 'data'))
assert.equal(env.PANGEA_ACP_RUNTIME_CONFIG, undefined)
assert.equal(env.DSH_HOME, undefined)
assert.equal(env.TEST_TOKEN, undefined)
const task = env.PANGEA_WORKER_TRANSPORT === 'desktop-cli'
for (const key of ['TEMP', 'TMP', 'TMPDIR']) assert.equal(env[key], join(cwd, task ? 'scratch' : 'temp'))
assert.equal(env.PANGEA_WORKER_SCRATCH, task ? join(cwd, 'scratch') : undefined)
for (const [key, provider] of Object.entries({
  NGA_HOME: 'pangea-nga', CODEAGENT3_CONFIG_PATH: 'pangea-codeagent', OPENCODE_CONFIG: 'pangea-opencode'
})) assert.equal(env[key], id === provider ? join(home, provider) : undefined)
if (id === 'pangea-codeagent') assert.equal(env.CODEAGENT3_WINDOWS_SHELL_TYPE, 'powershell')
if (id === 'pangea-opencode') {
  assert.equal(JSON.parse(env.OPENCODE_CONFIG_CONTENT).permission['pangea_*'], 'deny')
  if (task) assert.equal(JSON.parse(env.OPENCODE_PERMISSION).edit, 'ask')
}
await import('./peer.mjs')
