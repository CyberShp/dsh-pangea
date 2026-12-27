// Local test-only credentials for 127.0.0.1. Never issue production identities.
import {X509Certificate} from 'node:crypto'
import {execFileSync,spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {readFile,writeFile,mkdir} from 'node:fs/promises'

export const hasTLS=spawnSync('openssl',['version'],{stdio:'ignore'}).status===0

export async function certificateLab(folder,source,teamId,roles) {
  const path=name=>join(folder,name)
  const save=(name,value)=>writeFile(path(name),JSON.stringify(value),{mode:0o600})
  const openssl=(...args)=>execFileSync('openssl',args,{cwd:folder,stdio:['ignore','ignore','pipe']})
  await mkdir(folder,{mode:0o700})
  await writeFile(path('config.cnf'),'[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n[server]\nsubjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n[client]\nextendedKeyUsage=clientAuth\n')
  function create(name,purpose,serial){
    openssl('ecparam','-name','prime256v1','-genkey','-noout','-out',name+'.key')
    const args=['req','-sha256','-config','config.cnf','-new','-key',name+'.key','-subj','/CN='+name]
    if(!purpose)return openssl(...args,'-x509','-extensions','ca','-days','2','-out',name+'.crt')
    openssl(...args,'-out',name+'.csr')
    openssl('x509','-sha256','-req','-in',name+'.csr','-CA','authority.crt','-CAkey','authority.key','-set_serial',String(serial),
      '-extfile','config.cnf','-extensions',purpose,'-days','2','-out',name+'.crt')
  }
  const base=name=>({schema:1,teamId,ca:'authority.crt',cert:name+'.crt',key:name+'.key'})
  create('authority')
  create('service','server',1)
  const members=[]
  for(const [i,role] of roles.entries()) {
    const member='member'+i
    create(member,'client',i+2)
    const cert=new X509Certificate(await readFile(path(member+'.crt')))
    members.push({member,role,sha256:cert.fingerprint256.replaceAll(':','').toLowerCase()})
  }
  const service={...base('service'),source,state:'state',members:'members.json',listen:'127.0.0.1',port:0}
  await save('members.json',members)
  await save('service.json',service)
  const configure=async port=>{
    const origin='https://127.0.0.1:'+port
    for(const {member,role} of members)await save(member+'.json',{...base(member),member,role,origin})
  }
  return {members,service,path,save,configure}
}
