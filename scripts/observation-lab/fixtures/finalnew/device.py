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
 's':(['Dew',71],'hollow list -e','end.vols','hollow form ','hollow erase ','clear to reuse','P','vid@'),
 't':(['Fawn',33],'spire walk --full','eof!','spire make ','spire retire ','not open','F','cid:'),
 'u':(['Lime',74],'kiln census -f','done listing','kiln rent ','kiln end ','released','A','mark=')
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
   if key=='u':
    with lock()as d:
     u=d['unit']
     if u and 'queued' in u and 'finish' not in u:
      now=mono()
      if 'begin' not in u and (now-u['queued'])/1e6>740:
       u.update(begin=now,first=clock('array',now),phase='RUN')
       log('begin',uid=u['uid'],at=now,stamp=u['first'])
      if 'begin' in u:
       delta=(now-u['begin'])/1e6
       side='COLD' if delta<1470 or delta>=4380 else 'FILL' if delta<2920 else 'HOT'
       if u['lane']!=side:
        u.update(lane=side);log('layout',uid=u['uid'],at=now,lane=side)
       if delta>=5880:
        u.update(finish=now,last=clock('array',now),phase='SET')
        log('finish',uid=u['uid'],at=now,stamp=u['last'])
   time.sleep(.012 if key=='u' else .045)
 finally:stop()
def exec_request(node,line):
 if key=='u' and node in ('host','host2') and line=='tongs delta':
  x=probe(home,cfg,node)
  if x=='UNAVAILABLE':return 0,'time unavailable'
  tx,rm,rx=re.findall(r'-?\d+',x)
  return 0,f'request {tx} | at {rm} | answer {rx}'
 with lock()as d:
  u=d['unit']
  if node=='array':
   if line==inventory:
    body='   '.join(map(str,d['archive']))+'\r\n'
    if u:body+=name+'   '+str(1+u.get('count',0))+'\r\n'
    return 0,body+final
   if line==openCmd+name and u is None:
    u=d['unit']=dict(uid=letter+str(100000+uuid.uuid4().int%890000),count=0)
    if key=='s':
     u.update(cell='H1',copy='nil')
     answer=f'disk {name} {tag(u)}'
    elif key=='t':
     u.update(gate='FLOW',wait=[],done=[])
     answer=f'channel {name} {tag(u)}'
    else:
     u.update(phase='IDLE',lane='COLD',value='J2',listeners=[])
     answer=f'pool {name} {tag(u)} via=COLD byte=J2'
    log('create',instance=u)
    return 0,answer
   if line==closeCmd+name:
    d['unit']=None;log('release',prior=u,deleted=bool(u))
    return 0,('removed '+tag(u) if u else again)
   if u and key=='t' and line=='spire meter '+name:
    log('status',instance=u)
    return 0,f'{tag(u)} gate={u["gate"]} depth={len(u["wait"])}'
  if not u:return 2,'no context'
  if key=='s' and node=='host' and line=='slab pull -v '+u['uid']:
   value='blur' if variant=='missing' and u['count']==2 else u['cell']
   reply=f'{tag(u)} cell={value}'
  elif key=='s' and node=='host2' and line=='fossil read '+name:
   value=u['copy'];reply=f'{tag(u)} copy={value}'
  elif key=='t' and node=='host' and line=='docket journal --id='+u['uid']:
   value='/'.join(u['done']) or 'empty'
   if variant=='missing' and u['done']:value='unseen'
   reply=f'{tag(u)} log={value}'
  elif key=='u' and node in ['host','host2'] and line=='tongs fetch '+name:
   value=u['value']
   reply=f'{tag(u)} via={u["lane"]} byte={value}'
  else:return 2,'bad request'
  log('readback',node=node,sample=value,instance=u)
  return 0,reply

def operation(line):
 u=unit()
 if not u:return ''
 if key=='s':
  for op in ['pin','store','rewind','summary']:
   if line=='glint '+op+' '+u['uid']+(' A8' if op=='store' else ''):return op
 if key=='t':
  for op in ['stop','push','resume']:
   cmd='sluice '+op+' '+name
   if line==cmd and op!='push' or op=='push' and line in [cmd+' C6',cmd+' J8']:return op
 if key=='u':
  if line=='stove rebuild '+name:return 'rebuild'
  if line=='stove phase '+name:return 'phase'
 return ''
def change(line,verb):
 with lock()as d:
  u=d['unit']
  if not u:return 'no context'
  if key=='s':
   if verb=='pin' and u['copy']=='nil':u['copy']=u['cell'];ack='PINNED'
   elif verb=='store' and u['copy']!='nil':u.update(cell=line.split()[-1],count=u['count']+1);ack='STORED'
   elif verb=='rewind' and u['copy']!='nil':
    u.update(cell=u['copy'] if variant!='fault' else ['A8','Q0','R5'][subtype],count=u['count']+1);ack='RESTORED'
   else:return 'invalid'
   log('image',instance=u,verb=verb,reply=ack)
   return ack+' '+tag(u)
  if key=='t':
   if verb=='stop' and u['gate']=='FLOW':
    u['gate']='HOLD';ack='PAUSED'
   elif verb=='push' and u['gate']=='HOLD':
    u['wait'].append(line.split()[-1]);ack='QUEUED'
   elif verb=='resume' and u['gate']=='HOLD':
    if variant=='fault' and u['wait']==['C6','J8']:
     u['done']+=[['J8','C6'],['C6','J8','J8'],['C6']][subtype]
    else:u['done']+=u['wait']
    u.update(gate='FLOW',wait=[]);ack='DRAINED'
   else:return 'invalid'
   log('transit',instance=u,verb=verb,reply=ack)
   return ack+' '+tag(u)
  if u.get('queued'):return 'already accepted'
  u['queued']=mono();u['phase']='RUN';log('submit',uid=u['uid'])
  return 'SCHEDULED '+tag(u)
def history():
 u=unit()
 if not u:return 'no context'
 log('page',instance=u)
 if key=='s':
  return f'Live {tag(u)} image={"Y" if u["copy"]!="nil" else "N"} writes={u["count"]}'
 return f'Result {tag(u)} {u["phase"]}'+(f'\r\nactive {u["first"]} .. {u["last"]}' if 'finish' in u else '')
def watch(node):
 if key!='u' or node not in ('host','host2'):return 2
 with lock()as d:
  u=d['unit']
  if not u or u.get('queued') or node in u['listeners']:return 3
  u['listeners'].append(node);uid=u['uid'];identity=tag(u)
 log('listener',node=node,uid=uid)
 print(f'Meter {identity} site {node}',flush=True)
 rng=random.Random(str(cfg['seed'])+node)
 origin=last=mono();due=origin+rng.randint(210,260)*1000000
 lane=u['lane'];value=u['value'];count=bad=0;intervals=[];nextio=last
 faulted=False;injected=False
 while mono()-origin<480000000000 and not (audit/'shutdown').exists():
  u=unit();now=mono()
  if not u or u['uid']!=uid:return 5
  current='FILL' if node==cfg['impact'] and subtype==1 and variant=='fault' and u['lane']=='HOT' else u['lane']
  if now>=due or lane!=current:
   left=clock(node,last);right=clock(node,now)
   if right>left:
    text=f'time {left} .. {right} | hits {count} miss {bad} | {lane} + {value}'
    intervals.append(dict(node=node,uid=uid,left=left,right=right,lo=last,hi=now,good=count,err=bad,path=lane,value=value,line=text))
    intervals=intervals[-110:];lane=current;last=now
    faulted=bool(not injected and variant=='fault' and node==cfg['impact'] and u.get('begin') and 1870<=(now-u['begin'])/1e6<2470)
    if faulted:injected=True
    value='K3' if faulted and subtype==2 else u['value']
    count=bad=0;due=now+rng.randint(181,239)*1000000;nextio=now
   if u.get('finish') and (last-u['finish'])/1e6>=1800:
    past=[x for x in intervals if x['hi']>u['begin']-1930000000]
    lost=False
    for entry in past:
     drop=variant=='missing' and node==cfg['impact'] and not lost and entry['lo']>u['begin']+(820+subtype*1560)*1000000
     if drop:lost=True
     else:print(entry['line'],flush=True)
     log('sample',delivered=not drop,**entry)
    print(f'End {identity} site {node}',flush=True)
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
