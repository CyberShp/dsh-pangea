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
 'l':(['Grid',95,'base'],'quiltctl nodes -W','ALL@END','quiltctl weave ','quiltctl unweave ','empty set','K','pin~'),
 'm':(['Bell',19],'hoop ls -a','Ledger closed','hoop begin ','hoop release ','gone','N','unit:'),
 'n':(['Lark','permanent'],'latchbox enumerate','Table sealed','latchbox attach ','latchbox detach ','absent','T','tag!'),
 'o':(['Ripple',38],'corral stock -v','complete stock','corral open ','corral surrender ','no entry','B','ref:')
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
   if key=='o':
    with lock()as d:
     u=d['unit']
     if u and 'queued' in u and 'finish' not in u:
      now=mono()
      if 'begin' not in u and (now-u['queued'])/1e6>740:
       u.update(begin=now,first=clock('array',now),phase='WORKING')
       log('begin',uid=u['uid'],at=now,stamp=u['first'])
      if 'begin' in u:
       delta=(now-u['begin'])/1e6
       side='EAST' if delta<1370 else 'DUAL' if delta<3070 else 'WEST'
       if u['lane']!=side:
        u.update(lane=side);log('layout',uid=u['uid'],at=now,lane=side)
       if delta>=4510:
        u.update(finish=now,last=clock('array',now),phase='DONE')
        log('finish',uid=u['uid'],at=now,stamp=u['last'])
   time.sleep(.012 if key=='o' else .045)
 finally:stop()
def exec_request(node,line):
 if key=='o' and node in ['host','host2'] and line=='boreal xstamp':
  x=probe(home,cfg,node)
  if x=='UNAVAILABLE':return 0,'time unavailable'
  a,b,c=re.findall(r'-?\d+',x)
  return 0,f'a={a} | p={b} | b={c}'
 with lock()as d:
  u=d['unit']
  if node=='array':
   if line==inventory:
    body='   '.join(map(str,d['archive']))+'\r\n'
    if u:
     extra={'l':str(u.get('rev'))+' scratch','m':str(u.get('rev')),'n':'temporary','o':str(1+int(bool(u.get('finish'))))}[key]
     body+=name+'   '+extra+'\r\n'
    return 0,body+final
   if line==openCmd+name and u is None:
    u=d['unit']=dict(uid=letter+str(100000+uuid.uuid4().int%890000))
    if key=='l':
     u.update(mode='OPEN',value='A9',rev=20)
     body=f'weave {name} {tag(u)} config=OPEN rev=20'
    elif key=='m':
     u.update(value='C2',attempts=0,rev=40)
     body=f'ready {name} {tag(u)} serial=40'
    elif key=='n':
     u.update(pulse=0,mode='OFF',value='H1',end=0)
     body=f'attached {name} {tag(u)} pulse=0 source=H1'
    else:
     u.update(phase='IDLE',lane='EAST',value='D3',listeners=[])
     body=f'allocated {name} {tag(u)} layout=EAST content=D3'
    log('create',instance=u)
    return 0,body
   if line==closeCmd+name:
    d['unit']=None;log('release',prior=u,deleted=bool(u))
    return 0,('freed '+tag(u) if u else again)
   if u and key=='n' and re.fullmatch('latchbox tick '+name+r' [1-9][0-9]?',line):
    n=int(line.split()[-1]);u['pulse']+=n
    if u['mode']=='ACTIVE' and u['pulse']>=u['end']:
     u.update(mode='LAPSED',value='H1')
     if variant=='fault':u['value']=['T6','P7','Q2'][subtype]
    log('advance',instance=u,n=n)
    return 0,'TICKED '+tag(u)
  if not u:return 2,'not allocated'
  if key=='l' and node in ('host','host2') and line=='ferry tap pin:'+u['uid']:
   value='MASKED' if u['mode']=='FILTER' and node=='host2' else u['value']
   if u['rev']==22 and node==cfg['impact']:
    if variant=='fault':value=['MASKED','F3','H6'][subtype]
    if variant=='missing':value='void'
   response=f'{tag(u)} client={node} reply={value}'
  elif key=='m' and node=='host' and line=='vellum cat --base='+name:
   value='NO_SAMPLE' if u['attempts']==3 and variant=='missing' else u['value']
   response=f'{tag(u)} value={value} serial={u["rev"]}'
  elif key=='n' and node=='host' and line=='portico look '+name:
   value='NO_VIEW' if u['pulse']==3 and variant=='missing' else u['value']
   response=f'{tag(u)} seen={value}'
  elif key=='o' and node in ('host','host2') and line=='boreal fetch '+name:
   value=u['value']
   response=f'{tag(u)} layout={u["lane"]} content={value}'
  else:return 2,'invalid request'
  log('readback',node=node,sample=value,instance=u)
  return 0,response

def operation(line):
 u=unit()
 if not u:return ''
 if key=='l':
  if line=='shade peek '+u['uid']:return 'page'
  if line in ['shade apply '+u['uid'],'shade undo '+u['uid']]:return 'act'
 if key=='m':
  if line=='dock last '+name:return 'page'
  if re.fullmatch('dock post '+name+r' [A-Za-z0-9]{2} [A-Za-z0-9]{2}',line):return 'act'
 if key=='n':
  if line=='lease check '+name:return 'page'
  if re.fullmatch(r'lease (install|renew) '+name+r' [1-9][0-9]?',line):return 'act'
 if key=='o':
  if line=='balancer report '+name:return 'page'
  if line=='balancer relayout '+name:return 'act'
 return ''
def change(line):
 with lock()as d:
  u=d['unit']
  if not u:return 'not allocated'
  if key=='l':
   applying=line.split()[1]=='apply'
   if (u['mode']=='OPEN')!=applying:return 'invalid sequence'
   u['mode']='FILTER' if applying else 'OPEN';u['rev']+=1
   log('filter',instance=u);return 'ALTERED '+tag(u)
  if key=='m':
   index,value=line.split()[-2:]
   if u.get('nonce') is None:
    reply='SETTLED';u.update(value=value,nonce=index,rev=u['rev']+1)
   elif u['nonce']==index and u['value']==value:reply='REPLAY'
   else:
    reply='CLASH'
    if variant=='fault':u['value']=[value,'C2','U1'][subtype]
   u.update(attempts=u['attempts']+1,tag=index,proposed=value,reply=reply)
   log('post',instance=u);return reply+' '+tag(u)
  if key=='n':
   verb=line.split()[1]
   if verb=='install' and u['mode']!='OFF' or verb=='renew' and u['mode']!='ACTIVE':return 'not allowed'
   u.update(mode='ACTIVE',end=u['pulse']+int(line.split()[-1]),value='T6')
   log('lease',instance=u,verb=verb);return ('INSTALLED ' if verb=='install' else 'RENEWED ')+tag(u)
  if u.get('queued'):return 'already queued'
  u['queued']=mono();u['phase']='WORKING';log('submit',uid=u['uid'])
  return 'TAKEN '+tag(u)
def history():
 u=unit()
 if not u:return 'not allocated'
 log('page',instance=u)
 if key=='l':return f'Active | {tag(u)} config={u["mode"]} rev={u["rev"]}'
 if key=='m':return f'Final slip  {tag(u)}  tag={u.get("tag","-")} proposed={u.get("proposed","-")} attempts={u["attempts"]} reply={u.get("reply","-")}'
 if key=='n':return f'Now : {tag(u)} pulse={u["pulse"]} mode={u["mode"]} end={u["end"]}'
 return f'Ticket {tag(u)} {u["phase"]}'+(f'\r\nspan [{u["first"]},{u["last"]}) ms' if 'finish' in u else '')
def watch(node):
 if key!='o' or node not in ('host','host2'):return 2
 with lock()as d:
  u=d['unit']
  if not u or u.get('queued') or node in u['listeners']:return 3
  u['listeners'].append(node);uid=u['uid'];identity=tag(u)
 log('listener',node=node,uid=uid)
 print(f'OPENED {identity} at {node}',flush=True)
 rng=random.Random(str(cfg['seed'])+node)
 origin=last=mono();due=origin+rng.randint(210,260)*1000000
 lane=u['lane'];value=u['value'];count=bad=0;intervals=[];nextio=last
 faulted=False;injected=False
 while mono()-origin<480000000000 and not (audit/'shutdown').exists():
  u=unit();now=mono()
  if not u or u['uid']!=uid:return 5
  if now>=due or lane!=u['lane']:
   left=clock(node,last);right=clock(node,now)
   if right>left:
    text=f'delta {left}..{right} | ok {count} / bad {bad} | {lane} : {value}'
    intervals.append(dict(node=node,uid=uid,left=left,right=right,lo=last,hi=now,good=count,err=bad,path=lane,value=value,line=text))
    intervals=intervals[-110:];lane=u['lane'];last=now
    faulted=bool(not injected and variant=='fault' and node==cfg['impact'] and u.get('begin') and 1670<=(now-u['begin'])/1e6<2470)
    if faulted:injected=True
    value='M8' if faulted and subtype==2 else u['value']
    count=bad=0;due=now+rng.randint(205,266)*1000000;nextio=now
   if u.get('finish') and (last-u['finish'])/1e6>=1800:
    past=[x for x in intervals if x['hi']>u['begin']-1930000000]
    lost=False
    for entry in past:
     drop=variant=='missing' and node==cfg['impact'] and not lost and entry['lo']>u['begin']+(920+subtype*1050)*1000000
     if drop:lost=True
     else:print(entry['line'],flush=True)
     log('sample',delivered=not drop,**entry)
    print(f'CLOSED {identity} at {node}',flush=True)
    log('closed',node=node,uid=uid)
    return 0
  if now>=nextio:
   if not(faulted and subtype==1):
    failed=bool(faulted and subtype==0 and not bad)
    bad+=int(failed);count+=int(not failed)
    if u.get('begin') and not u.get('finish'):log('io',node=node,at=now,uid=uid,failed=failed,path=lane,value=value)
   nextio=now+rng.randint(16,34)*1000000
  time.sleep(.010 if node=='host' else .012)
 return 5
if __name__=='__main__':tick()
