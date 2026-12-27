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
  d=json.loads(state.read_text()) if state.exists() else {'archive':{'g':['Pylon',70],'h':['Sprig',29,'NONE'],'i':['Finch',32]}[family],'unit':None}
  prior=json.dumps(d)
  yield d
  if not state.exists() or json.dumps(d)!=prior:
   tmp=audit/'state-part.json';tmp.write_text(json.dumps(d));os.replace(tmp,state)
  fcntl.flock(guard,fcntl.LOCK_UN)
def unit():
 with lock() as d:return d['unit']
def tick():
 (audit/'clock-origin').write_text(str(mono()))
 stop=start(home,cfg)
 with lock() as d:log('online',origin=d['archive'])
 try:
  while os.getppid()!=1 and not (audit/'shutdown').exists():
   if family=='i':
    with lock() as d:
     u=d['unit']
     if u and u.get('queued') and not u.get('finish'):
      now=mono();elapsed=(now-u['queued'])/1e6
      if 'begin' not in u and elapsed>820:
       u.update(begin=now,first=clock('array',now),phase='RUNNING')
       log('begin',uid=u['uid'],at=now,stamp=u['first'])
      if 'begin' in u:
       elapsed=(now-u['begin'])/1e6
       path='OLD' if elapsed<1080 else 'MIX' if elapsed<2870 else 'NEW'
       if u['lane']!=path:
        u['lane']=path;log('routing',uid=u['uid'],at=now,lane=path)
       if elapsed>=4210:
        u.update(finish=now,last=clock('array',now),phase='ENDED')
        log('finish',uid=u['uid'],at=now,stamp=u['last'])
   time.sleep(.011 if family=='i' else .045)
 finally:stop()

def token(u):return {'g':'oid~','h':'ticket/','i':'label='}[family]+u['uid']
inventory={'g':'cairn directory -l','h':'etch roster','i':'sundial census'}[family]
allocate={'g':'cairn claim ','h':'etch checkout ','i':'sundial issue '}[family]+name
release={'g':'cairn drop ','h':'etch dispose ','i':'sundial retire '}[family]+name
def call(node,line):
 if family=='i' and node in ('host','host2') and line=='sand align':
  value=probe(home,cfg,node)
  if value=='UNAVAILABLE':return 0,'no time service'
  a,b,c=re.findall(r'-?\d+',value)
  return 0,f'sent {a}, received {c}, peer {b}'
 with lock() as data:
  u=data['unit']
  if family=='i' and node in ('host','host2') and line=='sand get '+name and u:
   return 0,f"{node}: {token(u)} format={u['lane']} data={u['value']}"
  if node!='array':return 2,'no such client service'
  if line==inventory:
   names='   '.join(map(str,data['archive']))+'\r\n'
   if u:
    rev=u.get('rev',1+int(bool(u.get('queued'))))
    names+=f"{name}   {rev}"+('   '+u['state'] if family=='h' else '')+'\r\n'
   return 0,names+{'g':'Directory/EOF','h':'==complete==','i':'roster closed'}[family]
  if line==allocate and not u:
   u=data['unit']=dict(uid={'g':'M','h':'H','i':'V'}[family]+str(100000+uuid.uuid4().int%880000))
   if family=='g':
    u.update(rev=3,value='X0');s=f'made {name} {token(u)} payload=X0 generation=3'
   elif family=='h':
    u.update(rev=8,value='D4',state='NONE',pending='-');s=f'checked {name} {token(u)} live=D4 version=8'
   else:
    u.update(lane='OLD',value='R5',phase='IDLE',listeners=[]);s=f'issued {name} {token(u)} format=OLD data=R5'
   log('create',instance=u)
   return 0,s
  if line==release:
   data['unit']=None;log('release',prior=u,deleted=bool(u))
   return 0,('retired '+token(u)) if u else ('none' if family=='g' else 'absent')
  if u and family=='g' and line=='cairn read --slot='+name:
   v='?' if variant=='missing' and u.get('ack')=='STALE' else u['value']
   return 0,f"{token(u)} payload={v} generation={u['rev']}"
  if u and family=='h':
   if line=='etch live '+u['uid']:return 0,f"{token(u)} live={u['value']} version={u['rev']}"
   if re.fullmatch('etch stage '+u['uid']+' [a-zA-Z0-9]{2}',line) and u['state']=='NONE':
    u.update(pending=line.split()[-1],state='DRAFT');log('stage',instance=u)
    return 0,f"STAGED {token(u)}"
 return 2,'invalid request'
def commands(u):
 if not u:return ('','')
 if family=='h':return ('edit discard '+u['uid'],'edit panel '+u['uid'])
 if family=='g':return ('rev offer '+name+' ','rev ledger '+name)
 return ('format carry '+name,'format bulletin '+name)
def operation(cmd):
 u=unit()
 if not u:return ''
 write,query=commands(u)
 if cmd==query:return 'page'
 if (cmd==write if family!='g' else re.fullmatch(write+r'\d+ [A-Z0-9]{2}',cmd)):return 'act'
 return ''
def change(cmd):
 with lock() as data:
  u=data['unit']
  if not u:return 'NO HOLDER'
  if family=='g':
   _,_,o,expected,value=cmd.split()
   assert o==name
   ack='STORED' if u['rev']==int(expected) else 'STALE'
   if ack=='STORED':u.update(value=value,rev=u['rev']+1)
   elif variant=='fault':u['value']=value
   u.update(tried=int(expected),ack=ack)
   log('offer',body=value,instance=u)
   return f"{token(u)} {ack}"
  if family=='h':
   if u['state']!='DRAFT':return 'NO DRAFT'
   if variant=='fault':u['value']=u['pending']
   u.update(pending='-',state='NONE',revoked=True)
   log('cancel',instance=u)
   return f"REMOVED {token(u)}"
  if u.get('queued'):return 'busy'
  u.update(queued=mono(),phase='RUNNING')
  log('submit',instance=u)
  return 'ADMITTED '+token(u)
def history():
 u=unit()
 if not u:return 'not allocated'
 log('page',instance=u)
 if family=='g':
  return f"This attempt │ {token(u)} │ {u.get('ack','EMPTY')} │ tried={u.get('tried','-')} current={u['rev']}"
 if family=='h':
  state='UNAVAILABLE' if variant=='missing' and u.get('revoked') else u['state']
  v='?' if state=='UNAVAILABLE' else u['pending']
  return f"Effective :: {token(u)} :: {state} candidate={v}"
 line=f"REAL {token(u)} {u['phase']}"
 if u.get('finish'):line+=f"\r\nperiod {u['first']} to {u['last']} ms"
 return line
def watch(node):
 if family!='i' or node not in ['host','host2']:return 2
 with lock() as d:
  u=d['unit']
  if not u or u.get('queued') or node in u['listeners']:return 3
  u['listeners'].append(node);tag=token(u);uid=u['uid']
 log('listener',node=node,uid=uid)
 print(f'JOIN {node} {tag}',flush=True)
 rng=random.Random(str(cfg['seed'])+node)
 origin=last=mono();due=last+rng.randint(224,293)*1000000
 path=u['lane'];value=u['value'];count=0;intervals=[];nextio=last
 while mono()-origin<360000000000 and not (audit/'shutdown').exists():
  u=unit();now=mono()
  if not u or u['uid']!=uid:return 5
  wrong=node==cfg['impact'] and variant=='fault' and u.get('begin') and 1540<=(now-u['begin'])/1e6<2270
  observed='R8' if wrong else u['value']
  if now>=due or path!=u['lane'] or value!=observed:
   left=clock(node,last);right=clock(node,now)
   if right>left:
    text=f"at {left} +until {right} :: read={count} error=0 :: {path} {value}"
    intervals.append(dict(node=node,uid=uid,left=left,right=right,lo=last,hi=now,good=count,err=0,path=path,value=value,line=text))
    intervals=intervals[-100:];path=u['lane'];value=observed
    count=0;last=now;due=now+rng.randint(206,284)*1000000
    nextio=now
   if u.get('finish') and (last-u['finish'])/1e6>=1950:
    past=[x for x in intervals if x['hi']>u['begin']-1980000000]
    lost=False
    for entry in past:
     drop=variant=='missing' and node==cfg['impact'] and not lost and entry['lo']>u['begin']+1410000000
     if drop:lost=True
     else:print(entry['line'],flush=True)
     log('sample',delivered=not drop,**entry)
    print(f'LEAVE {node} {tag}',flush=True)
    log('closed',node=node,uid=uid)
    return 0
  if now>=nextio:
   count+=1
   if u.get('begin') and not u.get('finish'):log('io',node=node,at=now,uid=uid,delivered=True,path=u['lane'],value=observed)
   nextio=now+rng.randint(19,40)*1000000
  time.sleep(.011 if node=='host' else .013)
 return 5
if __name__=='__main__':tick()
