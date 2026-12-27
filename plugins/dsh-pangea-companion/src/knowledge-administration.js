// Local administrator operations. No browser route calls this module.
// Never change permissions, assign a role, overwrite a library or clear locks.
import {createHash,randomUUID,X509Certificate} from 'node:crypto'
import {lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises'
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {catalog,checkForPrivateContent,teamIdentity,validPublishedObject} from './team-knowledge.js'
import {knowledgeFileLimit} from './knowledge-scale.js'
import {validMember,validRole,validTeamId} from './knowledge-connection.js'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
function requireValue(ok,message) { if(!ok)throw Error(message) }
const missing = e => { if(e.code!=='ENOENT')throw e; return null }
const exists = file => lstat(file).catch(missing)
async function folder(path) {
  requireValue(isAbsolute(path) && (await lstat(path)).isDirectory(),'请指定已存在且非链接的绝对目录')
  return realpath(path)
}
async function read(root,name) {
  const file=join(root,name)
  const stat=await lstat(file)
  requireValue(stat.isFile() && stat.size<=knowledgeFileLimit(name),'不是普通文件或超过容量限制 '+name)
  const data=await readFile(file)
  requireValue(data.length===stat.size,'读取期间文件发生变化 '+name)
  return data
}
function parse(bytes,name){
  try{return JSON.parse(bytes.toString('utf8'))}catch{throw Error('文件格式错误 '+name)}
}
async function create(root,name,data) {
  await writeFile(join(root,name),data,{flag:'wx',mode:0o600,flush:true})
}
function cleanName(name) {
  requireValue(typeof name==='string'&&name.trim()&&name.length<=60&&!/[\x00-\x1f]/.test(name),'请提供 1 至 60 字的团队名称')
  checkForPrivateContent(name)
  return name.trim()
}
async function emptyTarget(dest,source) {
  requireValue(isAbsolute(dest)&&!await exists(dest),'目标必须是尚不存在的绝对路径')
  const parent=await folder(dirname(dest))
  const path=relative(source,parent)
  requireValue(path==='..'||path.startsWith('..'+sep)||isAbsolute(path),'请在团队目录外建立备份或恢复副本')
  await mkdir(dest,{mode:0o700})
  await mkdir(join(dest,'objects'),{mode:0o700})
  await mkdir(join(dest,'inbox'),{mode:0o700})
}

export async function initializeTeam(directory,name) {
  const root=await folder(directory)
  const team={schema:1,id:randomUUID(),name:cleanName(name)}
  requireValue(!(await readdir(root)).length,'初始化只允许使用空目录')
  for (const area of ['objects','inbox']) await mkdir(join(root,area),{mode:0o770})
  await create(root,'catalog.json',JSON.stringify({schema:1,sequence:0,releases:[],revoked:[]}))
  await create(root,'team.json',JSON.stringify(team))
  return team
}

async function inbox(root) {
  return (await readdir(join(root,'inbox'))).filter(f=>f.endsWith('.json')).sort().map(f=>{
    requireValue(uuid.test(f.slice(0,-5)),'收件箱包含无效稿件文件名')
    return 'inbox/'+f
  })
}
async function scan(root,accept=async()=>{},replacement) {
  const identity=await teamIdentity(root)
  requireValue(!replacement||!identity,'已登记的团队库请使用备份，无需再次迁移')
  const team=replacement||identity
  requireValue(team,'缺少团队标识。请先核对旧库并完成登记')
  const initial=replacement?Buffer.from(JSON.stringify(replacement)):await read(root,'team.json')
  const index=await read(root,'catalog.json')
  const parsed=catalog(parse(index,'catalog.json'))
  const objects=new Set(),files=[]
  const add=async (file,bytes)=>{
    files.push([file,digest(bytes)])
    await accept(file,bytes)
  }
  for(const area of ['objects','inbox'])await folder(join(root,area))
  const proposals=await inbox(root)
  for(const r of parsed.releases){
    const name='objects/'+r.digest+'.json'
    const bytes=await read(root,name)
    const value=parse(bytes,name)
    requireValue(!objects.has(r.digest)&&validPublishedObject(r,value)&&
      Object.keys(value).every(k=>['body','operation','quality'].includes(k)),'知识对象内容或摘要异常 '+name)
    objects.add(r.digest)
    await add(name,bytes)
  }
  const seen=new Set()
  for(const r of parsed.revoked) {
    requireValue(objects.has(r.digest)&&!seen.has(r.digest),'停用记录不对应唯一发布版本')
    seen.add(r.digest)
  }
  let pending=0,returned=0
  const published=new Set(parsed.releases.map(r=>r.proposal))
  for (const name of proposals) {
    const bytes=await read(root,name)
    const {etag,...doc}=parse(bytes,name)
    const rejected=doc.status==='rejected'
    requireValue('inbox/'+doc.id+'.json'===name&&!['privateInputs','validation','approval'].some(k=>Object.hasOwn(doc,k))&&
      (rejected? !etag && !published.has(doc.id) : doc.status==='pending'&&etag===digest(JSON.stringify(doc))),
      '收件箱记录异常 '+name)
    if(rejected)returned++
    else if(!published.has(doc.id))pending++
    await add(name,bytes)
  }
  requireValue(!await exists(join(root,'publishing.lock'))&&
    (replacement?!await exists(join(root,'team.json')):initial.equals(await read(root,'team.json')))&&
    index.equals(await read(root,'catalog.json'))&&
    JSON.stringify(proposals)===JSON.stringify(await inbox(root)),'检查期间团队库发生变化或仍有写入锁，请稍后重试')
  await add('catalog.json',index)
  await add('team.json',initial)
  const report={team,sequence:parsed.sequence,releases:objects.size,revoked:seen.size,pending,returned,
    catalogBytes:index.length,files:files.length}
  return {...report,checksum:digest(JSON.stringify(files))}
}

export async function inspectTeam(directory) {
  const root=await folder(directory)
  const lock=await exists(join(root,'publishing.lock'))
  if (lock) return {team:await teamIdentity(root),locked:true,since:lock.birthtime.toISOString(),
    message:'请先核实所有维护者的写入进程。不会自动抢占发布锁。'}
  return scan(root)
}

export async function copyTeam(directory,destination,expected,legacyName) {
  const replacement=legacyName===undefined?null:{schema:1,id:randomUUID(),name:cleanName(legacyName)}
  const root=await folder(directory)
  if (expected!==undefined)requireValue(/^[a-f0-9]{64}$/.test(expected),'请提供备份时另外保存的完整校验值')
  const source=await scan(root,undefined,replacement)
  requireValue(expected===undefined||source.checksum===expected,'备份与提供的校验值不一致')
  await emptyTarget(destination,root)
  // The identity is the last file made visible to configured members.
  let identity
  const copied=await scan(root,async (name,bytes)=>{
    if(name==='team.json')identity=bytes
    else await create(destination,name,bytes)
  },replacement)
  requireValue(source.checksum===copied.checksum,'复制期间团队库已改变，请保留此隔离副本并重新备份')
  await create(destination,'team.json',identity)
  const verified=await scan(destination)
  requireValue(verified.checksum===source.checksum,'目标副本校验失败')
  return verified
}


// Produce public deployment descriptors only. The workstation obtains its
// own private key and trust anchor through the administrator's usual channel.
export async function prepareConnections(manifest,dest) {
  requireValue(isAbsolute(manifest)&&isAbsolute(dest)&&!await exists(dest),'请指定清单绝对路径和未占用的输出目录')
  const input=JSON.parse(await read(dirname(manifest),basename(manifest)))
  const {teamId,origin,members,offerRehearsal}=input
  const service=new URL(origin)
  requireValue(validTeamId(teamId)&&service.protocol==='https:'&&service.origin===origin,'请核对 HTTPS 服务地址和团队编号')
  requireValue(Array.isArray(members)&&members.length>0&&members.length<=10000,'请提供成员清单')
  const names=new Set(),certs=new Set(),roster=[],roles={maintainer:0,contributor:0,reader:0}
  const now=Date.now()
  for(const item of members){
    const {member,role,cert}=item
    requireValue(validMember(member)&&validRole(role)&&typeof cert==='string'&&cert.trim()&&!names.has(member),
      '请核对角色和成员编号，每人只能出现一次')
    const path=resolve(dirname(manifest),cert)
    const pem=await read(dirname(path),basename(path))
    requireValue(!pem.includes('PRIVATE KEY'),'成员清单只允许引用公钥证书，不能包含私钥')
    const leaf=new X509Certificate(pem)
    const sha256=digest(leaf.raw)
    requireValue(!certs.has(sha256)&&!leaf.ca&&Date.parse(leaf.validFrom)<=now&&Date.parse(leaf.validTo)>now,
      '成员证书重复、已失效或是签发机构证书')
    names.add(member)
    certs.add(sha256)
    roles[role]++
    roster.push({member,role,sha256})
  }
  await folder(dirname(dest))
  await mkdir(dest,{mode:0o700})
  for(const {member,role} of roster){
    const doc={schema:1,teamId,origin,member,role,ca:'team-ca.pem',cert:'member.pem',key:'member.key',
      ...(offerRehearsal===true?{offerRehearsal:true}:{})}
    await create(dest,'connection-'+member+'.json',JSON.stringify(doc,null,2))
  }
  await create(dest,'members.json',JSON.stringify(roster,null,2))
  return {teamId,origin,roles,total:roster.length,roster:digest(JSON.stringify(roster,null,2))}
}
