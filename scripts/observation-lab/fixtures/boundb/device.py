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
  d=json.loads(state.read_text()) if state.exists() else {'archive':['Elm',43,'resident'],'unit':None}
  prior=json.dumps(d)
  yield d
  if not state.exists() or json.dumps(d)!=prior:
   tmp=audit/'state-part.json';tmp.write_text(json.dumps(d));os.replace(tmp,state)
  fcntl.flock(guard,fcntl.LOCK_UN)
def unit():
 with lock() as d:return d['unit']
def token(u):return 'slot:'+u['uid']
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
  if node=='host' and u and line=='leafcat --slot='+u['uid']:
   payload='J2' if u['route']=='BLUE' else 'Q6'
   if u['count']==2:
    if variant=='fault':payload='J2'
    if variant=='missing':payload='unread'
   log('client',instance=u,observed=payload)
   return 0,f"{token(u)} edition={u['route']} body={payload}"
  if node!='array':return 2,'unknown client request'
  if line=='archway index complete':
   listed=' '.join(map(str,d['archive']))+'\r\n'
   if u:listed+=name+' '+str(1+u['count'])+' granted\r\n'
   return 0,listed+'List is final'
  if line=='archway issue '+name and not u:
   d['unit']=u={'uid':'L'+str(100000+uuid.uuid4().int%880000),'count':0,'route':'RED'}
   log('create',instance=u)
   return 0,f'granted {name} {token(u)} route=RED'
  if line=='archway relinquish '+name:
   d['unit']=None;log('release',prior=u,deleted=bool(u))
   return 0,('closed '+token(u)) if u else 'no lease'
 return 2,'unknown service'
def operation(cmd):
 u=unit()
 if not u:return ''
 if cmd=='path describe '+u['uid']:return 'page'
 if cmd in ['path choose '+u['uid']+' '+s for s in ['BLUE','RED']]:return 'act'
 return ''
def change(cmd):
 with lock() as d:
  u=d['unit']
  if not u or cmd.split()[-2]!=u['uid']:return 'refused'
  u.update(count=u['count']+1,route=cmd.split()[-1])
  log('select',instance=u)
  return 'SELECTED '+token(u)
def history():
 u=unit();log('page',instance=u)
 return f"Live map {token(u)} route={u['route']} count={u['count']}"
if __name__=='__main__':tick()
