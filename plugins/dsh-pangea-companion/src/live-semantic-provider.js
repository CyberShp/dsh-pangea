import { spawn } from 'node:child_process'
import { access, mkdtemp, rm, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { semanticUserEnv } from './desktop-user.js'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createCaseSemantics } from './live-case-semantics.js'

// Optional host transport. Both settings must be chosen by the deployment.
// Never infer an executable from the workspace or a case. No live gateway,
// skills, device environment, user directives or project cwd enter this call.
export function configuredCaseSemantics(env = process.env) {
  const binary = env.PANGEA_CASE_SEMANTIC_CLI
  const model = env.PANGEA_CASE_SEMANTIC_MODEL
  if (!binary || !path.isAbsolute(binary) || !model || !/^[\w][\w.-]{0,95}$/.test(model)) return
  const keep = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SystemRoot', 'SYSTEMROOT', 'PATH',
    'LANG', 'TMP', 'TEMP', 'TMPDIR', 'CODEX_HOME']
  const childEnv = Object.fromEntries(keep.filter(k => env[k]).map(k => [k, env[k]]))
  // Preserve the deployment's selected CLI profile without making it the
  // host profile or exposing its values to other providers and tools.
  if (env === process.env) Object.assign(childEnv, semanticUserEnv())
  const args = ['exec', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check', '-m', model,
    '-c', 'model_reasoning_effort="low"', '-c', 'web_search="disabled"', '-c', 'analytics.enabled=false',
    '--sandbox', 'read-only', '--json']
  for (const name of ['plugins','apps','memories','multi_agent','skill_search','shell_tool','shell_snapshot','unified_exec']) {
    args.push('--disable', name)
  }

  async function infer({ prompt, signal }) {
    signal.throwIfAborted()
    if (!(await stat(binary)).isFile()) throw new Error('语义解析命令必须指向可执行文件')
    await access(binary, constants.X_OK)
    const cwd = await mkdtemp(path.join(tmpdir(), 'pangea-case-intent-'))
    try {
      signal.throwIfAborted()
      const child = spawn(binary, [...args, '-C', cwd, '-'], {cwd, env: childEnv, signal, windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'], shell: false})
      const chunks = []
      let size = 0
      const code = await new Promise(resolve => {
        let failed = false
        child.stdout.on('data', data => {
          size += data.length
          if (size <= 1024 * 1024) chunks.push(data)
          else if (!failed) { failed = true; child.kill() }
        })
        child.once('error', () => { failed = true })
        child.stdin.once('error', () => { failed = true })
        child.once('close', result => resolve(failed ? -1 : result))
        child.stdin.end(prompt)
      })
      signal.throwIfAborted()
      if (code !== 0) throw new Error('语义解析器不可用')
      const events = Buffer.concat(chunks).toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
      const replies = events.filter(e => e.type === 'item.completed' && e.item?.type === 'agent_message')
      if (replies.length !== 1 || !events.some(e => e.type === 'turn.completed') ||
          events.some(e => e.item && !['agent_message', 'reasoning'].includes(e.item.type))) {
        throw new Error('语义解析输出异常')
      }
      return replies[0].item.text
    } finally {
      await rm(cwd, {recursive: true, force: true}).catch(() => {})
    }
  }
  return createCaseSemantics({ identity: 'codex/' + model + '/low/v1', infer,
    cacheRoot: path.isAbsolute(env.PANGEA_CASE_SEMANTIC_CACHE || '') ? env.PANGEA_CASE_SEMANTIC_CACHE : undefined })
}
