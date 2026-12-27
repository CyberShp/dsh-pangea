"""Standalone state machines. All input is data from an SSH loopback test."""
import os,time,json,re,uuid,fcntl,contextlib,random
from pathlib import Path
from clockwire import stamp,start,probe
home=Path.cwd()
audit=home/'audit'
cfg=json.loads((home/'spec-local.json').read_text())
key,name,variant=cfg['case'],cfg['name'],cfg['variant']
subtype=(cfg['round']-1)//3
def mono():return time.clock_gettime_ns(time.CLOCK_MONOTONIC)
def clock(node,t):return stamp(home,cfg,node,t)
def log(event,**data):
 b=(json.dumps(dict(event=event,time=time.time(),ns=mono(),pid=os.getpid(),**data),ensure_ascii=False)+'\n').encode()
 fd=os.open(audit/'device.jsonl',os.O_WRONLY|os.O_APPEND|os.O_CREAT,0o600)
 try:os.write(fd,b)
 finally:os.close(fd)
books={
 'p':(['Zinc',68],'loft scan full','over and out','loft issue ','loft close ','vacant','L','key='),
 'q':(['Bark',57],'sloop inspect -a','end-list','sloop seed ','sloop destroy ','nothing here','V','qid/'),
 'r':(['Cedar',46],'rotor all -x','Done listing','rotor new ','rotor free ','clear','S','sig~')
}
resident,inventory,final,openCmd,closeCmd,again,letter,prefix=books[key]
@contextlib.contextmanager
def lock():
 with (audit/'device.lock').open('a') as access:
  fcntl.flock(access,fcntl.LOCK_EX)
  f=audit/'device.json'
  d=json.loads(f.read_text()) if f.exists() else dict(archive=resident,unit=None)
  before=json.dumps(d)
  yield d
  if not f.exists() or before!=json.dumps(d):
   tmp=audit/'dev-updating.json';tmp.write_text(json.dumps(d));os.replace(tmp,f)
  fcntl.flock(access,fcntl.LOCK_UN)
def unit():
 with lock()as d:return d['unit']
def tag(u):return prefix+u['uid']
def tick():
 (audit/'clock-origin').write_text(str(mono()))
 stop=start(home,cfg)
 with lock()as d:log('online',origin=d['archive'])
 try:
  while os.getppid()!=1 and not (audit/'shutdown').exists():
   if key=='r':
    with lock()as d:
     u=d['unit']
     if u and 'queued' in u and 'finish' not in u:
      now=mono()
      if 'begin' not in u and (now-u['queued'])/1e6>740:
       u.update(begin=now,first=clock('array',now),phase='RUN')
       log('begin',uid=u['uid'],at=now,stamp=u['first'])
      if 'begin' in u:
       delta=(now-u['begin'])/1e6
       side='MAIN' if delta<1580 or delta>=3240 else 'AUX'
       if u['lane']!=side:
        u.update(lane=side);log('layout',uid=u['uid'],at=now,lane=side)
       if delta>=4510:
        u.update(finish=now,last=clock('array',now),phase='OVER')
        log('finish',uid=u['uid'],at=now,stamp=u['last'])
   time.sleep(.012 if key=='r' else .045)
 finally:stop()
def exec_request(node,line):
 if key=='r' and node in ('host','host2') and line=='iris correlate':
  x=probe(home,cfg,node)
  if x=='UNAVAILABLE':return 0,'time unavailable'
  tx,rm,rx=re.findall(r'-?\d+',x)
  return 0,f'local-out {tx} / remote-in {rm} / local-back {rx}'
 with lock()as d:
  u=d['unit']
  if node=='array':
   if line==inventory:
    body='   '.join(map(str,d['archive']))+'\r\n'
    if u:body+=name+'   '+str(1+u.get('count',0))+'\r\n'
    return 0,body+final
   if line==openCmd+name+(' 6'if key=='p'else '') and u is None:
    u=d['unit']=dict(uid=letter+str(100000+uuid.uuid4().int%890000))
    if key=='p':
     u.update(cap=6,count=0,used=0)
     answer=f'ledger {name} {tag(u)} cap=6'
    elif key=='q':
     u.update(count=0,messages=['B7','A6'],busy=False,ends=0)
     answer=f'new {name} {tag(u)} pending=2'
    else:
     u.update(phase='IDLE',lane='MAIN',value='V9',listeners=[])
     answer=f'domain {name} {tag(u)} feed=MAIN word=V9'
    log('create',instance=u)
    return 0,answer
   if line==closeCmd+name:
    d['unit']=None;log('release',prior=u,deleted=bool(u))
    return 0,('removed '+tag(u) if u else again)
   if u and key=='q' and line=='sloop counters '+name:
    return 0,f'{tag(u)} pending={len(u["messages"])} delivered={u["count"]}'
  if not u:return 2,'no context'
  if key=='p' and node=='host' and line=='abacus use --key='+u['uid']:
   value=u['used']
   if variant=='missing' and u['count']==4:value='offline'
   reply=f'{tag(u)} used={value} cap={u["cap"]}'
  elif key=='q' and node=='host' and line=='peep line '+name:
   value=u['messages'][0] if u['messages'] else 'empty'
   if u['ends']:
    if variant=='fault':value=['B7','X4','Z9'][subtype]
    if variant=='missing':value='lost'
   after=u['messages'][1]if len(u['messages'])>1 else 'empty'
   flag='BUSY' if u['busy'] else 'READY'
   reply=f'{tag(u)} first={value} state={flag} next={after}'
  elif key=='r' and node in ['host','host2'] and line=='iris frame '+name:
   value=u['value']
   reply=f'{tag(u)} feed={u["lane"]} word={value}'
  else:return 2,'bad request'
  log('readback',node=node,sample=value,instance=u)
  return 0,reply

def operation(line):
 u=unit()
 if not u:return ''
 if key=='p':
  if line=='ration slip '+u['uid']:return 'slip'
  m=re.fullmatch(r'ration (take|give) '+u['uid']+r' [1-9][0-9]?',line)
  if m:return m[1]
 if key=='q':
  m=re.fullmatch(r'dray (claim|requeue|settle) '+name,line)
  if m:return m[1]
 if key=='r':
  if line=='swing cycle '+name:return 'cycle'
  if line=='swing brief '+name:return 'brief'
 return ''
def change(line,verb):
 with lock()as d:
  u=d['unit']
  if not u:return 'no context'
  if key=='p':
   qty=int(line.split()[-1]);u.update(count=u['count']+1,verb=verb,qty=qty)
   if verb=='give':
    if qty>u['used']:return 'invalid'
    u.update(used=u['used']-qty,result='RETURNED')
   elif u['used']+qty>u['cap']:u['result']='LIMIT'
   else:
    u.update(used=u['used']+qty,result='GRANTED')
    if u['count']==4 and variant=='fault':u['used']=[6,2,4][subtype]
   log('quota',instance=u)
   return u['result']+' '+tag(u)
  if key=='q':
   if verb=='claim' and not u['busy'] and u['messages']:
    u.update(busy=True,count=u['count']+1);reply='SENT'
   elif verb=='requeue' and u['busy']:
    u['busy']=False;reply='BACK'
   elif verb=='settle' and u['busy']:
    u['messages'].pop(0);u.update(busy=False,ends=u['ends']+1);reply='ACK'
   else:return 'invalid'
   log('delivery',instance=u,verb=verb,reply=reply)
   return reply+' '+tag(u)
  if u.get('queued'):return 'already accepted'
  u['queued']=mono();u['phase']='RUN';log('submit',uid=u['uid'])
  return 'ACCEPT '+tag(u)
def history():
 u=unit()
 if not u:return 'no context'
 log('page',instance=u)
 if key=='p':
  return f'Filed >> {tag(u)} no={u["count"]} verb={u.get("verb","-")} qty={u.get("qty",0)} result={u.get("result","-")}'
 return f'Current > {tag(u)} {u["phase"]}'+(f'\r\nboundary from {u["first"]} until {u["last"]}' if 'finish' in u else '')
def watch(node):
 if key!='r' or node not in ('host','host2'):return 2
 with lock()as d:
  u=d['unit']
  if not u or u.get('queued') or node in u['listeners']:return 3
  u['listeners'].append(node);uid=u['uid'];identity=tag(u)
 log('listener',node=node,uid=uid)
 print(f'Listening on {node} {identity}',flush=True)
 rng=random.Random(str(cfg['seed'])+node)
 origin=last=mono();due=origin+rng.randint(210,260)*1000000
 lane=u['lane'];value=u['value'];count=bad=0;intervals=[];nextio=last
 faulted=False;injected=False
 while mono()-origin<480000000000 and not (audit/'shutdown').exists():
  u=unit();now=mono()
  if not u or u['uid']!=uid:return 5
  current='MAIN' if node==cfg['impact'] and subtype==1 and variant=='fault' else u['lane']
  if now>=due or lane!=current:
   left=clock(node,last);right=clock(node,now)
   if right>left:
    text=f'from {left} to {right} :: frames {count} ! {bad} :: feed {lane} / word {value}'
    intervals.append(dict(node=node,uid=uid,left=left,right=right,lo=last,hi=now,good=count,err=bad,path=lane,value=value,line=text))
    intervals=intervals[-110:];lane=current;last=now
    faulted=bool(not injected and variant=='fault' and node==cfg['impact'] and u.get('begin') and 1870<=(now-u['begin'])/1e6<2470)
    if faulted:injected=True
    value='L8' if faulted and subtype==2 else u['value']
    count=bad=0;due=now+rng.randint(181,239)*1000000;nextio=now
   if u.get('finish') and (last-u['finish'])/1e6>=1800:
    past=[x for x in intervals if x['hi']>u['begin']-1930000000]
    lost=False
    for entry in past:
     drop=variant=='missing' and node==cfg['impact'] and not lost and entry['lo']>u['begin']+(920+subtype*1050)*1000000
     if drop:lost=True
     else:print(entry['line'],flush=True)
     log('sample',delivered=not drop,**entry)
    print(f'Sealed on {node} {identity}',flush=True)
    log('closed',node=node,uid=uid)
    return 0
  if now>=nextio:
   failed=bool(faulted and subtype==0 and not bad)
   bad+=int(failed);count+=int(not failed)
   if u.get('begin') and not u.get('finish'):log('io',node=node,at=now,uid=uid,failed=failed,path=lane,value=value)
   nextio=now+rng.randint(16,34)*1000000
  time.sleep(.010 if node=='host' else .012)
 return 5
if __name__=='__main__':tick()
