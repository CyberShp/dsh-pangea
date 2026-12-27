import { spawn } from 'node:child_process'
import { randomBytes, generateKeyPairSync } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const { Server } = createRequire(path.join(process.env.PANGEA_VERIFY_ROOT, 'package.json'))('ssh2')

export async function startServers(root) {
  if (!path.isAbsolute(root)) throw new Error('Absolute trial path required')
  const endpoint = path.join(root, 'sim', 'endpoint.py')
  const audit = path.join(root, 'audit', 'wire.jsonl')
  mkdirSync(path.dirname(audit), { recursive: true, mode: 0o700 })
  const password = randomBytes(32).toString('hex')
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  })
  const ports = {}, servers = [], sockets = new Set(), jobs = new Set()
  let closing, serial = 0

  function sessionFor(node, session) {
    let pty = false, active
    session.on('pty', accept => { pty = true; accept?.() })
    session.on('signal', (accept, reject, { name }) => {
      if (!active || !['INT', 'TERM'].includes(name)) return reject?.()
      accept?.()
      active.stop('SIG' + name)
    })
    session.on('exec', (accept, reject, info) => launch('exec', accept, reject, info.command))
    session.on('shell', (accept, reject) => launch('shell', accept, reject, ''))

    function launch(type, accept, reject, command) {
      if (closing || active || command.includes('\0')) return reject?.()
      const channel = accept()
      if (!channel) return
      const id = ++serial
      const started = Date.now()
      const args = ['-B', endpoint, node, type]
      if (type === 'exec') args.push(command)
      const child = spawn('python3', args, { cwd: root })
      let stdin = 0, stdout = 0, stderr = 0, timer, eofTimer, sent, failed = false
      let finish
      const done = new Promise(resolve => { finish = resolve })
      const job = active = { done, stop, detach }
      jobs.add(job)
      function detach() {
        if (type !== 'shell') return stop()
        // The SSH client closes after the final expect. Let the endpoint see EOF
        // and reap its PTY before escalating to a signal.
        child.stdin.end()
        if (!eofTimer && !timer && child.exitCode == null && !child.signalCode) {
          eofTimer = setTimeout(stop, 550)
        }
      }
      function stop(signal = 'SIGTERM') {
        if (timer || child.exitCode != null || child.signalCode) return
        sent = signal
        child.kill(signal)
        timer = setTimeout(() => child.kill('SIGKILL'), 800)
      }
      child.once('error', () => { failed = true })
      child.stdin.on('error', () => {})
      channel.on('error', () => stop())
      channel.once('close', detach)
      channel.on('data', buf => { stdin += buf.length })
      child.stdout.on('data', buf => { stdout += buf.length })
      child.stderr.on('data', buf => { stderr += buf.length })
      channel.pipe(child.stdin)
      child.stdout.pipe(channel, { end: false })
      child.stderr.pipe(channel.stderr, { end: false })
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        clearTimeout(eofTimer)
        const exit_code = failed ? 127 : code ?? ({ SIGINT: 130, SIGTERM: 143, SIGKILL: 137 }[signal] ?? 1)
        const event = {
          id, at: new Date().toISOString(), started_ms: started, ended_ms: Date.now(),
          node, type, pty, command: command.replaceAll(password, '[redacted]'),
          signal: signal || sent || null, exit_code, bytes: stdout + stderr,
          stdin_bytes: stdin, stdout_bytes: stdout, stderr_bytes: stderr,
        }
        appendFileSync(audit, JSON.stringify(event) + '\n', { mode: 0o600 })
        if (channel.writable && !channel.destroyed) {
          channel.exit(exit_code)
          channel.end()
        }
        jobs.delete(job)
        active = null
        finish()
      })
    }
  }

  function close() {
    if (!closing) closing = (async () => {
      const waits = servers.map(server => new Promise(resolve => server.close(resolve)))
      for (const job of jobs) { job.detach(); waits.push(job.done) }
      for (const socket of sockets) socket.destroy()
      await Promise.all(waits)
    })()
    return closing
  }

  try {
    for (const node of ['host', 'host2', 'array']) {
      const server = new Server({ hostKeys: [privateKey] }, client => {
        client.on('error', () => client.end())
        client.on('authentication', ctx => {
          if (ctx.method === 'password' && ctx.username === 'simulator' && ctx.password === password) ctx.accept()
          else ctx.reject(['password'])
        })
        client.on('ready', () => client.on('session', accept => sessionFor(node, accept())))
      })
      // Include sockets still negotiating SSH so shutdown cannot strand a handshake.
      server._srv.on('connection', socket => {
        sockets.add(socket)
        socket.once('close', () => sockets.delete(socket))
      })
      servers.push(server)
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      ports[node] = server.address().port
    }
    return { ports, password, close }
  } catch (error) {
    await close()
    throw error
  }
}
