import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const helper = fileURLToPath(new URL('./live-skill-script.py', import.meta.url))
// Builders return plain argv-style command lines for one gateway target.
const command = /^[\p{L}\p{N}_.\/-][\p{L}\p{N}\t _.:\[\]~=,@\/+%'"-]*$/u

// Expand a captured source string. Only the normal CLI execution path contacts the gateway.
export async function expandSkillScript(source, params) {
  if (typeof source !== 'string' || !params || typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('expected script source and a JSON object for --params')
  }
  const python = process.env.PANGEA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const input = JSON.stringify({ source, params })
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile(python, ['-I', '-S', '-X', 'utf8', helper], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      timeout: 3000, killSignal: 'SIGKILL', windowsHide: true,
    }, (error, out, err) => error ? reject(new Error(err.trim() || error.message)) : resolve(out))
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
  const lines = JSON.parse(stdout)
  if (!Array.isArray(lines) || !lines.length || lines.some(line => typeof line !== 'string' || !command.test(line))) {
    throw new Error('build(params) must return a nonempty list of single-line commands without shell operators')
  }
  return lines
}
