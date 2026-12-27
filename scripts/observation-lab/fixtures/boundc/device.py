"""Standalone simulated devices. The CLI is a finite vocabulary, never a shell."""
import os,json,uuid,time,fcntl,random,contextlib,re
from pathlib import Path
from clockwire import start,probe,stamp
home=Path.cwd()
audit=home/'audit'
cfg=json.loads((home/'spec-local.json').read_text())
family=cfg['case']
name=cfg['name']
variant=cfg['variant']
def mono():return time.clock_gettime_ns(time.CLOCK_MONOTONIC)
def clock(n,t):return stamp(home,cfg,n,t)
def log(event,**kw):
 raw=(json.dumps(dict(event=event,time=time.time(),ns=mono(),pid=os.getpid(),**kw),ensure_ascii=False)+'\n').encode()
 fd=os.open(audit/'device.jsonl',os.O_WRONLY|os.O_APPEND|os.O_CREAT,0o600)
 try:os.write(fd,raw)
 finally:os.close(fd)
@contextlib.contextmanager
def lock():
 with (audit/'device.lock').open('a') as guard:
  fcntl.flock(guard,fcntl.LOCK_EX)
  state=audit/'device.json'
  d=json.loads(state.read_text()) if state.exists() else {'archive':['Reed',82,'resident'],'unit':None}
  prior=json.dumps(d)
  yield d
  if not state.exists() or json.dumps(d)!=prior:
   tmp=audit/'state-part.json';tmp.write_text(json.dumps(d));os.replace(tmp,state)
  fcntl.flock(guard,fcntl.LOCK_UN)
def unit():
 with lock() as d:return d['unit']
def token(u):return 'note='+u['uid']
def tick():
 (audit/'clock-origin').write_text(str(mono()))
 close=start(home,cfg)
 with lock() as data:log('online',origin=data['archive'])
 try:
  while os.getppid()!=1 and not (audit/'shutdown').exists():time.sleep(.04)
 finally:close()
def call(node,line):
 with lock() as d:
  u=d['unit']
  if node=='host' and u and line=='spoolscan pull ref:'+u['uid']:
   sample=u['content']
   if len(u['requests'])==2 and variant=='missing':sample='n/a'
   log('readback',instance=u,sample=sample)
   return 0,f"snapshot {token(u)} rev={u['rev']} result={sample}"
  if node!='array':return 2,'unsupported input'
  if line=='mantle list all':
   rows=' '.join(map(str,d['archive']))+'\r\n'
   if u:rows+=name+' '+str(u['rev'])+' scratch\r\n'
   return 0,rows+'-end of table-'
  if line=='mantle assign '+name and not u:
   d['unit']=u={'uid':'N'+str(100000+uuid.uuid4().int%880000),'hold':'ON','requests':[],'content':'W4','rev':6}
   log('create',instance=u)
   return 0,'assigned '+name+' '+token(u)+' seal=ON rev=6'
  if line=='mantle forget '+name:
   d['unit']=None;log('release',prior=u,deleted=bool(u))
   return 0,('forgot '+token(u)) if u else 'not present'
 return 2,'unknown request'
def operation(cmd):
 u=unit()
 if not u:return ''
 if cmd=='seal status '+u['uid']:return 'page'
 if cmd=='seal lift '+u['uid'] or cmd in ['append try '+u['uid']+' '+s for s in ['F8','P9']]:return 'act'
 return ''
def change(cmd):
 with lock() as d:
  u=d['unit']
  if not u:return 'missing object'
  if cmd=='seal lift '+u['uid']:
   u['hold']='OFF'
   log('lift',instance=u)
   return 'OPENED '+token(u)
  if cmd not in ['append try '+u['uid']+' '+s for s in ['F8','P9']]:return 'bad input'
  item=cmd.split()[-1]
  locked=u['hold']=='ON'
  u['requests'].append(item)
  if not locked:
   u['rev']+=1
   if variant!='fault':u['content']=item
  log('attempt',instance=u,accepted=not locked)
  return ('PROTECTED ' if locked else 'APPLIED ')+token(u)
def history():
 u=unit();log('panel',instance=u)
 return f"Current • {token(u)} seal={u['hold']} rev={u['rev']} calls={len(u['requests'])}"
if __name__=='__main__':tick()
