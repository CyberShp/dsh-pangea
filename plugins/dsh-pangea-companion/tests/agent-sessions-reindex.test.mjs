import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { AgentSessionStore } from '../src/agent-sessions.js'

// Stop only the disposable writer. Its log append has finished and its index
// is still in a temporary file. The next process sees the actual disk state.
const writer = `
  import fs from 'node:fs/promises'
  import { syncBuiltinESMExports } from 'node:module'
  const [url, root, name] = process.argv.slice(1)
  const rename = fs.rename
  fs.rename = async (from,to) => {
    if (to.endsWith(name)) {
      process.send('before index')
      setInterval(()=>{},1000)
      await new Promise(()=>{})
    }
    return rename(from,to)
  }
  syncBuiltinESMExports()
  const { AgentSessionStore } = await import(url)
  const store = new AgentSessionStore({dataRoot:root,runId:'test'})
  const meta = {provider:'pangea-opencode', remote_session_id:'saved', action_id:'analysis'}
  await Promise.all(Array.from({length:64}, (_,n)=>store.append(meta, {
    type:'session_update',update:{sessionUpdate:'agent_message_chunk',content:{text:'片段'+n}}
  })))
`

for (const prefix of [false, true, 'released']) test('kill transcript writer before ' +
    (prefix === 'released' ? 'replacing pre-patch' : prefix ? 'replacement' : 'first') + ' index publication', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'session-reindex-'))
  const options = { dataRoot, runId:'test' }
  const store = new AgentSessionStore(options)
  const meta = {provider:'pangea-opencode',remote_session_id:'saved',action_id:'analysis'}
  let child, exited
  try {
    await mkdir(store.runRoot, {recursive:true})
    if (prefix) {
      const first = await store.append(meta,{type:'session_bound'})
      if (prefix==='released') {
        delete first.log_position
        await writeFile(path.join(store.root,first.session_id+'.json'),JSON.stringify(first))
      }
    }
    const url = new URL('../src/agent-sessions.js',import.meta.url).href
    child = spawn(process.execPath, ['--input-type=module','-e',writer,url,dataRoot,'.json'],
      {cwd:dataRoot, stdio:['ignore','ignore','inherit','ipc']})
    exited = once(child, 'exit')
    const [at] = await Promise.race([once(child,'message',{signal:AbortSignal.timeout(12000)}), exited])
    assert.equal(at,'before index')
    assert.ok(child.kill('SIGKILL'))
    const [code,signal] = await exited
    assert.ok(signal==='SIGKILL' || (process.platform==='win32' && code>0))
    const next = new AgentSessionStore(options)
    // A user may open the transcript before continuing the task.
    const files = await readdir(store.root)
    const [entry] = (await next.list()).items
    assert.ok(entry?.session_id)
    const previous = await next.read(entry.session_id)
    assert.equal(previous.events.length, prefix ? 65 : 64)
    assert.deepEqual((await readdir(store.root)).sort(),files.sort())
    const index = await next.append(meta,{type:'session_update',replay:true,
      update:{sessionUpdate:'agent_message_chunk',content:{text:'片段0'}}})
    const id = index.session_id
    const file = path.join(store.root,id+'.jsonl')
    const raw = await readFile(file)
    await next.append(meta,{type:'session_bound'})
    const count = (prefix ? 1 : 0) + 65
    const view = await next.read(id)
    assert.equal(view.session.event_count,count)
    assert.equal(view.events.length,count)
    assert.equal(view.session.history_replay_skipped,true)
    assert.equal(view.events.at(-1).seq,raw.length+1)
    assert.deepEqual(view.events.filter(x=>x.update).map(x=>x.update.content.text),
      Array.from({length:64},(_,n)=>'片段'+n))
    assert.ok((await readFile(file)).subarray(0,raw.length).equals(raw))
  } finally {
    if (child?.pid && child.exitCode===null && child.signalCode===null) {
      child.kill('SIGKILL')
      await exited
    }
    await rm(dataRoot, {recursive:true,force:true})
  }
})
