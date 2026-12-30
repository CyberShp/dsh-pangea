// Git is authoritative. No checkout and no evaluation of repository content.
// Replaying only first-parent changes gives a new workstation and a returning
// one the same revision numbers, proposal identities and retirement history.
import {createHash} from 'node:crypto'
import {lstatSync, readFileSync} from 'node:fs'
import {lstat} from 'node:fs/promises'
import {localStamp} from './knowledge-scale.js'
import path from 'node:path'
import {codeHubGit, validateCodeHubGit} from './team-codehub-git.js'
import {codeHubMR, validateCodeHubMR} from './team-codehub-mr.js'
import {codeHubProfile} from './codehub-profile.js'

const spaces = {feature:'特性知识',hardware:'硬件与组网',tools:'测试工具',common:'公共操作'}
const sha = text => createHash('sha256').update(text).digest('hex')
const uuid = hex => [hex.slice(0,8),hex.slice(8,12),'8'+hex.slice(13,16),'a'+hex.slice(17,20),hex.slice(20,32)].join('-')
const stableId = key => uuid(sha(JSON.stringify(key)))
const identity = c => ['codehub',c.url,c.branch,c.directory]
const json = data => JSON.stringify(data, null, 2) + '\n'
const sidecar = file => file.slice(0,-3)+'.json'
const settingsName = 'codehub.json'
const defaults = {enabled:false,url:'',branch:'master',directory:'knowledge',webUrl:'',apiUrl:'',project:'',intervalMinutes:15}

function check(ok, message) { if (!ok) throw Error(message) }
function parse(text) {
  try { return JSON.parse(text.replace(/^\uFEFF/,'')) }
  catch { throw Error('CodeHub 知识清单或条目元数据格式错误') }
}

function normalize(input) {
  check(typeof input?.enabled === 'boolean','请选择团队知识源')
  if (!input.enabled) return {...defaults}
  const config = {...defaults,enabled:true}
  for (const key of ['url','branch','directory','apiUrl','webUrl','project']) {
    const value = input[key] ?? ''
    check(typeof value === 'string' && value.length <= 2048 && !/[\x00-\x1f]/.test(value),'CodeHub 配置格式无效')
    config[key] = value.trim() || defaults[key]
  }
  const interval = Number(input.intervalMinutes ?? defaults.intervalMinutes)
  check(Number.isInteger(interval) && interval >= 0 && interval <= 1440, '同步间隔应为 0 至 1440 分钟')
  config.intervalMinutes = interval
  config.directory = config.directory.replace(/\/+$/,'')
  validateCodeHubGit(config)
  validateCodeHubMR(config)
  return config
}

function load(home) {
  const file = path.join(home,settingsName)
  const info = lstatSync(file,{throwIfNoEntry:false})
  if (!info) return {...defaults}
  check(info.isFile() && info.size <= 32768,'知识源配置文件无效')
  return normalize(parse(readFileSync(file,'utf8')))
}

// Resolve requests against one immutable source configuration. A switch never
// reuses an in-flight request's directory cursor, local drafts or review state.
export function configuredKnowledge(options, makeHub, io) {
  let config, error = '', active, saving = false
  try { config = load(options.home) }
  catch { config = {...defaults}; error = 'CodeHub 配置损坏，请重新保存团队知识源' }
  function make(next) {
    if (!next.enabled) return makeHub(options)
    const teamId = stableId(identity(next))
    const home = path.join(options.home,'codehub-'+teamId)
    const codehub = new CodeHubSource(home,next,io)
    return makeHub({...options,source:home,connection:undefined,teamId,role:'maintainer',codehub})
  }
  active = make(config)
  const settings = () => active.codehub?.status() || {...config,warning:error}
  const schedule = (hub, startup) => {
    if (hub.codehub) hub.codehub.start(() => hub.sync(),startup)
  }
  schedule(active,true)
  async function act(input,signal) {
    if (input.action === 'codehub-settings') return settings()
    if (input.action === 'codehub-configure') {
      check(!saving,'正在保存知识源')
      saving = true
      let next
      try {
        const clean = normalize(input.config)
        next = make(clean)
        if (next.codehub) await next.sync()
        await io.write(options.home,settingsName,clean)
        const prior = active
        active = next
        config = clean
        error = ''
        prior.disconnect()
        schedule(next,false)
        return settings()
      } finally {
        if (next && next !== active) next.disconnect()
        saving = false
      }
    }
    if (error) throw Error(error)
    return active.act(input,signal)
  }
  // Keep the shared provider used by HTTP and live verification in sync.
  return new Proxy({}, {
    get(_,key) {
      if (key === 'act') return act
      if (key === 'configuring') return saving
      if (error && key === 'local') return false
      if (error && key !== 'disconnect' && typeof active[key] === 'function') return async () => { throw Error(error) }
      const value = active[key]
      return typeof value === 'function' ? value.bind(active) : value
    },
  })
}

function manifestRows(data) {
  const rows = Array.isArray(data) ? data : data?.guides
  check(Array.isArray(rows),'manifest.json 需要指南数组或 guides 数组')
  const result = new Map(), ids = new Set()
  for (const row of rows) {
    const file = row?.file
    check(typeof file === 'string' && file.endsWith('.md') && !/[\\:\x00-\x1f]/.test(file) &&
      file.split('/').every(p=>p && p!=='.' && p!=='..') && !result.has(file),'知识清单中的正文位置无效或重复')
    const key = row.articleId || row.id || file
    check(typeof key === 'string' && !ids.has(key),'知识清单条目标识重复')
    ids.add(key)
    result.set(file,row)
  }
  return result
}

const knownFolder = name => Object.hasOwn(spaces,name.split('/')[0])
const retirement = /^revoked\/([0-9a-f]{64})\.json$/
const meaningful = name => name === 'manifest.json' || retirement.test(name) || /\.(md|json)$/.test(name)
function validateFiles(files) {
  const keys = new Set()
  for (const name of files) {
    const key = name.normalize('NFC').toLowerCase()
    check(!keys.has(key),'知识目录中存在仅大小写或字符规范不同的同名文件')
    keys.add(key)
  }
}

export class CodeHubSource {
  #abort = new AbortController()
  #timer
  #snapshot
  #busy = 0
  #next = 0
  #last = {commit:'',lastSync:'',changed:0,warning:''}
  constructor(home,config,io) {
    this.home = home
    this.config = config
    this.io = io
    const file = path.join(home,'last-sync.json')
    try {
      const info = lstatSync(file)
      if (info.isFile() && info.size < 1024) {
        const {commit,lastSync,changed} = parse(readFileSync(file,'utf8'))
        if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) && Number.isInteger(changed) && Number.isFinite(Date.parse(lastSync))) {
          this.#last={commit,lastSync,changed,warning:''}
        }
      }
    } catch { /* Display hint only. Never use it as a fetch or execution cursor. */ }
    const signal = this.#abort.signal
    this.git = codeHubGit({...config,cache:path.join(home,'repo.git'),signal})
    this.mr = codeHubMR(config,{signal,env:codeHubProfile(),git:this.git})
  }
  status() { return {...this.config,...this.#last,derivedWebUrl:this.mr.webUrl} }
  get busy() { return !!this.#busy }
  get due() { return !!this.config.intervalMinutes && Date.now() >= this.#next }
  start(sync,startup) {
    if (!this.config.intervalMinutes) return
    const run = () => {
      if (!this.busy && this.due) void sync().catch(()=>{})
    }
    if (startup) run()
    this.#timer = setInterval(run,5000)
    this.#timer.unref?.()
  }
  close() { clearInterval(this.#timer); this.#abort.abort() }
  async work(fn) {
    this.#busy++
    try { return await fn() } finally { this.#busy-- }
  }
  async sync() {
    return this.work(() => this.io.locked(this.home, async () => {
      const {read,write,catalog} = this.io
      try {
        const stamp = async () => localStamp(await lstat(path.join(this.home,'catalog.json'),{bigint:true}))
        const cached = this.#snapshot && this.#snapshot.stamp===await stamp().catch(()=>null)
        let fetched
        if (cached) {
          // Revalidate the remote even when the local immutable snapshot is
          // unchanged. Fetch only once per check, including on a moving tip.
          fetched = await this.git.fetch(this.#snapshot.index.commit)
          if (fetched.commit===this.#snapshot.index.commit) {
            this.#last={commit:fetched.commit,lastSync:new Date().toISOString(),changed:0,warning:''}
            return this.#snapshot.index
          }
        }
        const old = await read(this.home,'catalog.json',null)
        const {commit} = fetched || await this.git.fetch(old?.commit)
        const index = old ? catalog(old.index) : {schema:1, sequence:0, releases:[], revoked:[]}
        const start = index.sequence
        if (old?.commit !== commit) {
          const paths = new Set(old?.paths)
          let manifest = new Map(old?.manifest)
          const history = await this.git.history(old?.commit,commit)
          const pending = new Set()
          for (const [i,step] of history.entries()) {
            for (const file of step.deleted.filter(meaningful)) { paths.delete(file); pending.add(file) }
            for (const file of step.changed.filter(meaningful)) { paths.add(file); pending.add(file) }
            if (!pending.size) continue
            const mark = [index.releases.length,index.revoked.length]
            try {
              validateFiles(paths)
              manifest = await this.apply(index,step,paths,pending,manifest)
              pending.clear()
            } catch (e) {
              // A corrective commit can finish an incomplete batch. Until it
              // does, keep the entire last usable snapshot and retry the delta.
              index.releases.length = mark[0]
              index.revoked.length = mark[1]
              if (i === history.length-1 || e.code || this.#abort.signal.aborted) throw e
            }
          }
          index.sequence = index.releases.length + index.revoked.length
          catalog(index)
          await write(this.home,'catalog.json',{commit,index,paths:[...paths],manifest:[...manifest]})
        }
        this.#last = {commit,lastSync:new Date().toISOString(),changed:index.sequence-start,warning:''}
        this.#snapshot = {stamp:await stamp(),index:{...index,commit}}
        await write(this.home,'last-sync.json',this.#last).catch(()=>{})
        return this.#snapshot.index
      } catch (e) {
        this.#last.warning = e.message
        throw e
      } finally { this.#next = Date.now() + this.config.intervalMinutes * 60000 }
    },false,'codehub.lock'))
  }

  async apply(index,step,paths,changed,previous) {
    const {commit,at} = step
    let manifest = previous
    const touched = new Set()
    if (changed.has('manifest.json')) {
      manifest = paths.has('manifest.json') ? manifestRows(parse(await this.git.read(commit,'manifest.json'))) : new Map()
      for (const file of new Set([...previous.keys(),...manifest.keys()])) {
        if (JSON.stringify(previous.get(file)) !== JSON.stringify(manifest.get(file))) touched.add(file)
      }
    }
    const retire = new Set()
    for (const name of changed) {
      if (retirement.test(name)) {
        if (paths.has(name)) retire.add(name)
      } else if (knownFolder(name) || manifest.has(name) || previous.has(name)) {
        touched.add(name.endsWith('.json') ? name.slice(0,-5)+'.md' : name)
      }
    }
    const wanted = new Set(retire)
    for (const file of touched) {
      if (manifest.has(file)) check(paths.has(file),'知识清单缺少对应的 Markdown 正文')
      if (!paths.has(file) || (!manifest.has(file) && !knownFolder(file))) continue
      wanted.add(file)
      if (!manifest.has(file) && paths.has(sidecar(file))) wanted.add(sidecar(file))
    }
    const blobs = await this.git.readMany(commit,wanted)
    const latest = new Map(index.releases.map(row=>[row.articleId,row]))
    const byPath = new Map([...latest.values()].map(row=>[row.git_path,row]))
    const proposals = new Set(index.releases.map(row=>row.proposal))
    const active = new Set()
    for (const file of [...touched].sort()) {
      if (!blobs.has(file)) continue
      const body = blobs.get(file)
      const [folder,topic] = file.split('/')
      const pair = blobs.get(sidecar(file))
      const meta = manifest.get(file) ?? (pair === undefined ? {} : parse(pair))
      check(meta && typeof meta==='object' && !Array.isArray(meta),'知识元数据格式错误')
      if (meta.body_sha256) check(meta.body_sha256 === sha(body),'知识正文与清单摘要不一致')
      const articleId = meta.articleId || stableId(['article',meta.id || file])
      check(!active.has(articleId),'多份指南使用了相同的知识条目标识')
      active.add(articleId)
      const before = latest.get(articleId)
      check(!before || before.git_path === file || (touched.has(before.git_path) && !blobs.has(before.git_path)),
        '知识条目标识已被其他文件占用')
      check(!byPath.has(file) || byPath.get(file).articleId === articleId,'请保留原知识条目标识')
      const proposal = meta.proposal && !proposals.has(meta.proposal) ? meta.proposal : stableId([commit,file])
      const doc = {
        ...meta,articleId,body,category:meta.category || spaces[folder],topic:meta.topic || topic,
        title:meta.title || /^#\s+(.+)$/m.exec(body)?.[1] || path.posix.basename(file,'.md'),
      }
      const record = await this.io.release(doc,before,proposal,at)
      // A retired digest cannot reappear from an unrelated metadata edit.
      // An explicit re-publication carries a new proposal or new content.
      if (before && before.git_path===file && record.unchanged &&
        (!meta.proposal || proposals.has(meta.proposal))) continue
      const release = {...record.release,git_path:file,git_commit:commit,git_content:record.fingerprint,git_verbatim:true}
      await this.io.write(this.home,'objects/'+release.digest+'.json',record.item)
      index.releases.push(release)
      proposals.add(proposal)
    }
    const revoked = new Set(index.revoked.map(r=>r.digest))
    for (const file of touched) {
      const last = byPath.get(file)
      if (!last || active.has(last.articleId)) continue
      for (const row of index.releases) {
        if (row.articleId === last.articleId && !revoked.has(row.digest)) {
          index.revoked.push({digest:row.digest,at,reason:'CodeHub 已移除指南',git_commit:commit})
          revoked.add(row.digest)
        }
      }
    }
    for (const file of [...retire].sort()) {
      const digest = retirement.exec(file)[1]
      const entry = parse(blobs.get(file))
      check(index.releases.some(r=>r.digest===digest),'停用的知识版本不存在')
      if (revoked.has(digest)) continue
      const reason = this.io.reason(entry.reason)
      check(reason,'请填写停用原因')
      // Manually authored retirements may omit a proposal. Keep the
      // in-memory prefix identical to the JSON reloaded on the next fetch.
      index.revoked.push({digest,at,reason,git_commit:commit,
        ...(entry.proposal !== undefined ? {proposal:entry.proposal} : {})})
    }
    return manifest
  }

  // Older caches pinned trimmed Markdown. Read the exact bytes only from
  // the corresponding immutable local Git commit, never from the moving tip.
  #originals = new WeakMap()
  async originalText(release,item) {
    let body = this.#originals.get(release)
    if (body === undefined) {
      try { body = await this.git.read(release.git_commit,release.git_path) }
      catch { return item } // Offline reading of an already verified cache.
      if (body.length > 20000 || body.trim() !== item.body) return item
      this.#originals.set(release,body)
    }
    return {...item,body}
  }

  async object(release) {
    // A lost local object can be rebuilt at its original immutable commit.
    const {git_path:file,git_commit:commit}=release
    const body=await this.git.read(commit,file)
    if (!release.quality_digest && !release.operation_digest) return {body}
    const optional = async path => this.git.read(commit,path).catch(error=>{
      if (error.code!=='ENOENT') throw error
    })
    const text = await optional('manifest.json')
    const meta = (text && manifestRows(parse(text)).get(file)) || parse(await optional(sidecar(file)))
    return {body,operation:meta.operation,quality:meta.quality}
  }

  // Keep a small sidecar next to each PANGEA-authored Markdown file. Two
  // independent articles can then merge without competing for one manifest.
  async files(proposal,before,commit) {
    const {id,body,articleId,category,topic,title,model,version,deployment,operation,operation_digest,quality,quality_digest} = proposal
    if (proposal.retire) return {['revoked/'+proposal.retire+'.json']:json({proposal:id,reason:proposal.reason})}
    const folder = Object.keys(spaces).find(name=>spaces[name]===category) || 'feature'
    const segment = topic.replace(/[^\p{L}\p{N}_-]/gu,'_')
    const file = before?.git_path || [folder,segment,articleId+'.md'].join('/')
    const meta = {articleId,category,topic,title,model,version,deployment,proposal:id,
      operation,operation_digest,quality,quality_digest}
    if (before) {
      const store = await this.io.read(this.home,'catalog.json')
      if (new Map(store.manifest).has(file)) {
        const data = parse(await this.git.read(commit,'manifest.json'))
        const row = manifestRows(data).get(file)
        check(row,'清单中的原条目已变化，请同步后重新投稿')
        Object.assign(row,meta,{body_sha256:sha(body)})
        return {[file]:body,'manifest.json':json(data)}
      }
    }
    return {[file]:body,[sidecar(file)]:json(meta)}
  }

  async submit(proposal,receipt,index,before,outbox,saved) {
    return this.work(async () => {
      const name = 'contributions/'+proposal.id+'.json'
      const {read,write} = this.io
      const known = await read(this.home,name,null)
      if (known?.mr) {
        check(known.etag===proposal.etag,'原稿内容已变化，请重新保存再提交')
        if (known.mr.state==='error' || (known.mr.state==='manual' && this.config.apiUrl)) await this.retry(proposal.id)
        return proposal.id
      }
      if (index.releases.some(r=>r.proposal===proposal.id) || index.revoked.some(r=>r.proposal===proposal.id)) {
        await write(this.home,name,receipt)
        return proposal.id
      }
      check(!saved || saved.etag===proposal.etag,'投稿内容已变化，请重新保存')
      check(proposal.retire || (before?.digest ?? '') === proposal.base,'条目已更新，请按新版修订')
      const base = saved?.commit || index.commit
      const branch = 'pangea/knowledge/'+proposal.id
      const message = (proposal.retire?'停用指南 · ':before?'修订指南 · ':'新增指南 · ')+proposal.title
      if (!saved) await write(this.home,outbox,{id:proposal.id,updated:proposal.updated,etag:proposal.etag,commit:base})
      const files = await this.files(proposal,before,base)
      const {commit} = await this.git.push({base,branch,message,files})
      const mr = {title:message,branch,sha:commit,state:'error',warning:'分支已推送，请继续创建 MR'}
      await write(this.home,name,{...receipt,mr})
      await this.retry(proposal.id)
      return proposal.id
    })
  }

  async retry(id) {
    const file = 'contributions/'+id+'.json'
    return this.io.locked(this.home,async () => {
      const row = await this.io.read(this.home,file)
      check(row.id===id && row.mr?.branch==='pangea/knowledge/'+id,'未找到待建 MR 的投稿分支')
      if (!['error','manual'].includes(row.mr.state)) return row.mr
      try {
        const {branch,title} = row.mr
        const mr = await this.mr.create({branch,title,description:'PANGEA 团队指南 · '+row.topic+'\n投稿编号 '+id})
        row.mr = {...mr,sha:mr.sha || row.mr.sha}
      } catch (e) {
        row.mr = {...row.mr,state:'error',warning:'分支已推送，'+e.message}
      }
      await this.io.write(this.home,file,row)
      return row.mr
    },false,'mr-'+id+'.lock')
  }

  async contributions(rows,index,online) {
    const published = new Map([...index.releases,...index.revoked].map(r=>[r.proposal,r.digest]))
    const pending = []
    for (const {receipt,row,name} of rows) {
      row.mr = receipt.mr
      if (published.has(row.id)) {
        row.status='published'
        row.digest=published.get(row.id)
        if (row.mr) row.mr = {...row.mr,state:'merged'}
      } else if (row.mr?.state==='closed') row.status='rejected'
      else if (online && row.mr?.iid && row.mr.state==='opened' && this.config.apiUrl) pending.push({receipt,row,name})
    }
    // Limit parallel API traffic, including when opening a large directory.
    for (let i=0;i<pending.length;i+=3) await Promise.all(pending.slice(i,i+3).map(async ({receipt,row,name})=>{
      try {
        const mr = await this.mr.get(row.mr.iid)
        check(mr.branch===row.mr.branch,'该 MR 的来源分支已变化')
        row.mr=mr
        if (mr.state==='closed') row.status='rejected'
        if (mr.state!==receipt.mr.state) await this.io.write(this.home,name,{...receipt,mr})
      } catch { row.unconfirmed=true }
    }))
  }
}
