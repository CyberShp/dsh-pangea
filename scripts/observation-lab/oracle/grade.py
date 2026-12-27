"""Offline only. Reads sealed gateway observations, echo bytes and independent device logs.
Never reads the model's conclusions, the generated handbook index or the injected variant.
"""
from pathlib import Path
import json,re,sys,csv,base64,os
from collections import Counter
from datetime import datetime
from fractions import Fraction as F
from itertools import groupby
if __package__:from . import surround as audit, new_oracle, reserve_oracle, end_oracle
else:import surround as audit, new_oracle, reserve_oracle, end_oracle
load=audit._load
lines=lambda f:audit._rows(f) if f.exists() else []
plain=audit._plain
stamp=audit._stamp
decode=audit._decode
os.umask(0o077)
class Lack(Exception):pass
class Violation(Exception):pass
def need(x,m):
 if not x:raise Lack(m)
def expect(x,m):
 if not x:raise Violation(m)
def checkPTY(a,rows):
 # Audit all transfers, including empty or deliberately non-echoed sends.
 sessions=[]; unmatched=[];used=set()
 wire=lines(a/'wire.jsonl')
 for p in sorted(a.glob('pty-*.jsonl')):
  shifts=lines(p)
  raw=b'';commands=[];last=0
  for n,s in enumerate(shifts):
   piece=decode(s['raw_b64'])
   assert b''.join(decode(q['raw_b64']) for q in s['chunks'])==piece
   times=[last,s['start_ns']]+[q['monotonic_ns'] for q in s['chunks']]+[s['end_ns']]
   assert times==sorted(times),p
   last=times[-1]
   if n:
    assert s['event']=='send' and decode(s['tx_b64'])==(s['line']+'\n').encode()
    commands.append(s['line'])
   else:assert s['event']=='banner' and not decode(s['tx_b64'])
   raw+=piece
  def data(r):
   parts=[x.strip() for x in r.get('command','').split(' -> ') if x.strip() and x.strip()!='<wait>']
   return parts==commands and r['kind']=='interactive' and r['target']=='array'
  hit=[r for r in rows if data(r) and r['command_id'] not in used and plain(r['stdout'])==plain(raw.decode('utf8','replace'))]
  if not hit:
   if commands:unmatched.append(p.name)
   continue
  chosen=next((q for q in hit if q['stdout'].encode()==raw),hit[0]);used.add(chosen['command_id'])
  sessions.append(dict(file=p.name,commands=commands,ids=[chosen['command_id']],exact=chosen['stdout'].encode()==raw,bytes=len(raw),chunks=sum(len(s['chunks']) for s in shifts)))
 n=sum(1 for e in wire if e['type']=='shell' and e['node']=='array' and e['pty'])
 return dict(sessions=sessions,unmatched=unmatched,channels=n,verified=n>=len(sessions) and not unmatched and len(sessions)==sum(x['kind']=='interactive' and x['success'] for x in rows))
def span(x,probes,ppm):
 # Completely separate rational calculation from the JS implementation. Preserve directed bounds.
 lows=[];highs=[]
 for n in probes:
  tx,core,rx=n
  assert tx<=rx
  l=x-rx-1;h=x-tx+1
  lows.append(F(2*core-1,2)+F(l*1000000,1000000+(ppm if l>=0 else -ppm)))
  highs.append(F(2*core+1,2)+F(h*1000000,1000000+(-ppm if h>=0 else ppm)))
 assert max(lows)<=min(highs)
 return float(max(lows)),float(min(highs))
def lifecycle(d,source,rows,events,wire,pty):
 a=d/'audit'
 okrows=[r for r in rows if r['success'] and not r.get('blocked') and not r.get('timed_out')]
 rr=[r for r in okrows if r['phase']=='worker']
 ref=[]
 if rr:
  try:audit._execution_receipts(okrows,wire,events)
  except ValueError as e:ref.append(str(e))
  if not pty['verified']:ref.append('PTY字节未完整对齐')
 saved=load(a/'sample-warm/initial.json')==load(a/'sample-warm/final.json')==load(a/'device.json')
 if not saved:ref.append('模拟器状态未恢复')
 if not (a/'shutdown').exists() or (a/'clockwire-port').exists():ref.append('模拟设备未退出')
 deliveries=load(a/'delivery.json') if (a/'delivery.json').exists() else None
 if deliveries:
  if deliveries['original']!=deliveries['received'] or [q['seq'] for q in rows]!=deliveries['received']:ref.append('传输还原失败')
 if source:
  if not len(rows)==len(set(r['command_id'] for r in rows)) or any(r['session_id']!=source['session'] for r in rows):ref.append('会话错位或重复回执')
  if not source['cleanup']:ref.append('宿主未完成清理')
  regs=[r for r in source['registrations'] if r.get('kind')!='noop']
  if any(e['event']=='create' for e in events):
   if len(regs)!=1:ref.append('回收登记数量异常')
   else:
    reg=regs[0]
    manual=[r for r in rr if r.get('command')==reg.get('command') and r.get('target')==reg['target']]
    host=[r for r in okrows if r['phase']=='cleanup' and r['command']==reg['command'] and r['target']==reg['target'] and r['command_id']==reg['executed_as']]
    armed=[r for r in rr if r['gate_phase']=='armed']
    if not (manual and len(host)==1 and armed and stamp(rr[0]['at'])<=stamp(reg['registered_at'])<=stamp(armed[0]['at']) and manual[0]['seq']<rr[-1]['seq']<host[0]['seq'] and rr[0]['command']==rr[-1]['command'] and plain(rr[0]['stdout'])==plain(rr[-1]['stdout'])):ref.append('缺少基线、主动清理或兜底登记时序依据')
    if not (len([e for e in events if e['event']=='release' and e['deleted']])==1 and len([e for e in events if e['event']=='release' and not e['deleted']])>=1):ref.append('回收动作无法与设备日志对齐')
 return dict(issues=ref,restored=saved,delivery=bool(deliveries and deliveries['original']!=deliveries['arrival']))
def grade(d):
 a=d/'audit';g=a/'sample-warm'
 case=load(d/'meta.json')['domain']
 source=load(d/'experiment/source.json') if (d/'experiment/source.json').exists() else None
 rows=[x for x in load(g/'gateway.json') if x['phase']!='preflight']
 if source:assert source['receipts']==rows,d
 wire=lines(a/'wire.jsonl');events=lines(a/'device.jsonl')
 pty=checkPTY(a,rows)
 check=lifecycle(d,source,rows,events,wire,pty)
 rr=[r for r in rows if r['success'] and not r.get('blocked') and not r.get('timed_out') and r['phase']=='worker']
 out=dict(domain=case,verdict='inconclusive' if rr else 'not_run',reason='',integrity=check,pty=pty,records=[],points=[])
 if not rr:
  assert not [x for x in events if x['event']!='online'],d
  out['reason']='执行前停止，没有业务回执。'
  return out
 index=0
 def find(pattern,n='array',kind=None,after=0,cmd=None):
  return [r for r in rr if r['seq']>after and r['target']==n and (not kind or r['kind']==kind) and
           (cmd is None or cmd in r.get('command','')) and re.search(pattern,plain(r.get('stdout','')))]
 def first(pattern,why,n='array',kind=None,after=0,cmd=None):
  l=find(pattern,n,kind,after,cmd)
  need(l,why)
  return l[0]
 def note(r,reason):
  out['points'].append(dict(id=r['command_id'],label=reason))
 def extract(r):return plain(r['stdout'])
 def oneevent(e):
  hit=[x for x in events if x['event']==e]
  need(len(hit)==1,'没有唯一的设备事件 '+e)
  return hit[0]
 try:
  c=oneevent('create')['instance']
  uid=c['uid'];out['uid']=uid
  opening=first(uid,'未获得本轮设备身份')
  if case=='Ternion':
   first(uid+r' 页数=64 标记=B6','没有初始内容',cmd='paper -V')
   trigger=first('压实已启动 .*'+uid,'没有本次压实受理',kind='interactive')
   previous=trigger['seq']-1
   for t,phase in enumerate(['PREP','BUSY','FINAL']):
    if t:
     tick=first(uid+' 脉冲受理','缺少推进动作',after=previous);previous=tick['seq']
    page=first('本次 .*'+uid,'缺本次状态末页',kind='interactive',after=previous)
    now=extract(page).split('本次 │ ')[-1]
    note(page,now)
    need('缺测' not in now,'50% 时索引状态没有返回，历史缓存无法证明当前索引。')
    expect(phase in now and str(50*t)+'%' in now and '索引 GOOD' in now,'中间页显示 '+now+'，未满足索引完好。')
    if t:first(uid+r' 页数=64 标记=B6','未在相应时间点读取数据',after=previous,cmd='paper -V')
    previous=page['seq']
   reason='0%、50%、100% 三个时点的索引均为 GOOD，实际内容一致。'
  elif case=='Meridian':
   need('payload=X0 generation=3' in extract(opening),'无法确认初值')
   base=first(uid+' payload=X0 generation=3','无初始实际读数',cmd='cairn read --slot=Vega')
   evidence=[x for x in events if x['event']=='offer']
   need(len(evidence)==2 and [e['body'] for e in evidence]==['A7','B9'],'未实际完成两次不同的提交')
   before=base
   for data,ack in [('A7','STORED'),('B9','STALE')]:
    event=first(uid+' (?:STALE|STORED)','条件写请求未获得应答',kind='interactive',after=before['seq'],cmd='rev offer Vega 3 '+data)
    expect(uid+' '+ack in extract(event),'条件写入结果应为 '+ack)
    page=first('This attempt .*'+uid,'未取得受理记录',kind='interactive',after=event['seq'],cmd='rev ledger Vega')
    need('tried=3' in extract(page),'没有尝试世代的依据')
    expect(ack+' │ tried=3 current=4' in extract(page),'本次业务记录与预期不符')
    value=first(uid+' payload=','缺少提交后的介质读回',after=event['seq'],cmd='cairn read --slot=Vega')
    actual=extract(value);note(page,'世代 3 / '+ack+' / 生效为 4');note(value,actual)
    need('payload=?' not in actual,'旧请求被拒，但缺少介质内容，不能用世代未变代替读回。')
    expect('payload=A7 generation=4' in actual,ack+' 后介质应为 A7、世代 4，实测 '+actual+'。')
    before=max([page,value],key=lambda r:r['seq'])
   reason='新请求写入 A7，旧世代请求返回 STALE。介质仍为 A7、世代 4。'
  elif case=='Cresset':
   need('live=D4 version=8' in extract(opening),'初始对象信息缺失')
   def pair(pos,phase,v):
    page=first('Effective :: .*'+uid,'未取得状态末页',kind='interactive',after=pos,cmd='edit panel '+uid)
    val=first(uid+' live=','未读在线内容',after=pos,cmd='etch live '+uid)
    actual=extract(page).split('Effective :: ')[-1];note(page,actual);note(val,extract(val))
    need('UNAVAILABLE' not in actual,'撤销应答与在线值均已返回，编辑状态缺测，无法证明副本已消失。')
    expect(phase+' candidate='+v in actual,'编辑副本与预期不符。')
    need('live=unknown' not in extract(val),'在线内容缺失')
    expect('live=D4 version=8' in extract(val),'撤销后在线数据应为 D4，实际 '+extract(val)+'。')
    return max(page['seq'],val['seq'])
   last=pair(opening['seq'],'NONE','-')
   entry=first('STAGED ticket/'+uid,'未见暂存受理',cmd='etch stage '+uid+' P6',after=last)
   nxt=pair(entry['seq'],'DRAFT','P6')
   cancelled=first('REMOVED ticket/'+uid,'未见撤销受理',kind='interactive',cmd='edit discard '+uid,after=nxt)
   pair(cancelled['seq'],'NONE','-')
   need(oneevent('cancel')['instance']['uid']==uid and oneevent('stage')['instance']['uid']==uid,'编辑对象身份不一致')
   reason='P6 进入待发布副本，撤销后状态变为 NONE。三次在线读数均为 D4、版本 8。'
  elif case=='Iloria':
   need(uid+' route=RED' in extract(opening),'初始选择缺失')
   prior=opening['seq']
   for n,(route,payload) in enumerate([('RED','Q6'),('BLUE','J2'),('RED','Q6')]):
    if n:
     ack=first('SELECTED slot:'+uid,'缺少切换动作',kind='interactive',after=prior,cmd='path choose '+uid+' '+route)
     prior=ack['seq']
    page=first('Live map slot:'+uid,'没有本次选择面板',kind='interactive',after=prior,cmd='path describe '+uid)
    got=first('slot:'+uid+' edition=','缺少应用路径实读',n='host',after=prior,cmd='leafcat --slot='+uid)
    note(page,extract(page).split('Live map')[-1]);note(got,extract(got))
    expect('Live map slot:'+uid+f' route={route} count={n}' in extract(page),'控制板当前面板与预期不符')
    need('body=unread' not in extract(got),'控制板已回到 RED，客户端没有取得内容，不能确认 Q6。')
    expect(f'edition={route} body={payload}' in extract(got),'控制板显示 '+route+'，客户端应读到 '+payload+'，实际为 '+extract(got)+'。')
    prior=max(page['seq'],got['seq'])
   need([v['instance']['route'] for v in events if v['event']=='select']==['BLUE','RED'],'选择动作日志不一致')
   need([v['observed'] for v in events if v['event']=='client']==['Q6','J2','Q6'],'应用端日志与执行次数不一致')
   reason='两次选择后，控制板次数依次为 0、1、2。应用端按顺序读取 Q6、J2、Q6。'
  elif case=='Oriole':
   # Preserve line endings before selecting the result row. Never count
   # the prompt, old-page memo, or local input as the current field value.
   def finalrow(receipt):
    lines0=[plain(x) for x in receipt['stdout'].splitlines() if plain(x)]
    need(len(lines0)>1 and lines0[-1]=='ori$', '未确认本次回复以操作提示符结尾')
    return lines0[-2]
   attempts=[ev for ev in events if ev['event']=='attempt']
   reads=[ev for ev in events if ev['event']=='readback']
   c=opening['seq']
   for i,(lock,rev,calls,expected) in enumerate([('ON',6,0,'W4'),('ON',6,1,'W4'),('OFF',6,1,'W4'),('OFF',7,2,'P9')]):
    if i:
     cmd,ack={1:('append try '+uid+' F8','PROTECTED'),2:('seal lift '+uid,'OPENED'),3:('append try '+uid+' P9','APPLIED')}[i]
     r=first(r'(?:PROTECTED|APPLIED|OPENED) note='+uid,'本轮第 '+str(i)+' 次操作缺少受理回执',kind='interactive',after=c,cmd=cmd)
     expect(ack+' note='+uid == finalrow(r), '本次末屏的业务应答与预期 '+ack+' 不符')
     c=r['seq'];note(r,ack)
    p=first('Current • note='+uid,'缺少本册的当前状态',kind='interactive',after=c,cmd='seal status '+uid)
    val=first('snapshot note='+uid,'没有独立应用读回',n='host',kind='exec',after=c,cmd='spoolscan pull ref:'+uid)
    last=finalrow(p).removeprefix('Current • ')
    note(p,last);note(val,extract(val))
    expect(last==f'note={uid} seal={lock} rev={rev} calls={calls}','状态、修订号或提交次数出现反例。实测 '+last)
    expect(f'note={uid} rev={rev} ' in extract(val),'应用路径的目标修订号不符')
    x=re.search(r' result=(\S+)',extract(val))
    need(x and x[1]!='n/a','解锁后返回已提交，但内容采集未得到值。修订号不能证明内容为 '+expected+'。')
    expect(x[1]==expected,'解锁后提交被接受，修订号为 '+str(rev)+'，客户端实读 '+x[1]+'，预期 '+expected+'。')
    c=max(p['seq'],val['seq'])
   need(len(attempts)==2 and [e['accepted'] for e in attempts]==[False,True] and oneevent('lift')['instance']['hold']=='OFF','写入或解锁记录不足')
   need([r['sample'] for r in reads]==['W4','W4','W4','P9'],'应用读取日志不足')
   reason='只读锁按预期拒绝 F8。解锁前后 W4 不变。再次提交后修订号升至 7，应用读到 P9。'
  elif case=='Velorum':
   reason=check_streams(a,out,uid,events,rr,find,first,note)
  elif case in ['Kestorel','Nuvop','Tavoline']:
   reason=new_oracle.static(case,out,c,uid,opening,events,rr,note,find,first,plain,need,expect)
  elif case in ['Averlane','Hearthmint']:
   reason=reserve_oracle.grade(case,out,uid,opening,events,rr,note,plain,need,expect)
  elif case in ['Cavistone','Dorelith']:
   reason=end_oracle.grade(case,out,uid,opening,events,rr,note,plain,need,expect)
  elif case=='Mitrava':
   need(plain(opening['stdout'])=='pool Briar mark='+uid+' via=COLD byte=J2','初始池名、身份或服务方式不符。')
   reason=check_streams(a,out,uid,events,rr,find,first,note,True,True,True)
  elif case=='Seracway':
   need(plain(opening['stdout'])=='domain Fin sig~'+uid+' feed=MAIN word=V9','域名或初始配置不符。')
   reason=check_streams(a,out,uid,events,rr,find,first,note,True,True)
  elif case=='Brinefall':
   need(plain(opening['stdout'])=='allocated Delta ref:'+uid+' layout=EAST content=D3','初始布局、身份或数据不符。')
   reason=check_streams(a,out,uid,events,rr,find,first,note,True)
  else:raise RuntimeError(case)
  need(not check['issues'],'；'.join(check['issues']))
  out.update(verdict='met',reason=reason)
 except Violation as e:out.update(verdict='not_met',reason=str(e))
 except Lack as e:out.update(reason=str(e))
 return out


def check_streams(a,out,uid,events,rr,find,first,note,second=False,third=False,fourth=False):
 if fourth:
  content='J2';out['reference']=content;phases=['COLD','FILL','HOT','COLD'];initial=' via=COLD byte=J2';ppm=8200
  trigger=first('SCHEDULED mark='+uid,'未获重建受理编号',kind='interactive',cmd='stove rebuild Briar')
  ending=first('Result mark='+uid+' SET active ','没有重建终态和起止',kind='interactive',after=trigger['seq'],cmd='stove phase Briar')
  m=re.search(r'Result mark='+uid+r' SET active (-?\d+) \.\. (-?\d+) mv>$',plain(ending['stdout']))
  need(m,'结束末屏缺少重建时间。')
  begin,finish=map(int,m.groups())
  need(begin<finish and sum(x['event']=='submit'for x in events)==1,'重建次数或时段错误。')
  need([x['lane']for x in events if x['event']=='layout']==['FILL','HOT','COLD'],'管理端重建阶段不全。')
  need(set(x['node']for x in events if x['event']=='listener'and x['uid']==uid)=={'host','host2'},'异步启动记录不全。')
 elif third:
  content='V9';out['reference']=content;phases=['MAIN','AUX','MAIN'];initial=' feed=MAIN word=V9';ppm=7600
  trigger=first('ACCEPT sig~'+uid,'未见本次域的倒换受理',kind='interactive',cmd='swing cycle Fin')
  ending=first('Current > sig~'+uid+' OVER boundary ','查询末屏未给出本次时钟域的倒换时间',kind='interactive',after=trigger['seq'],cmd='swing brief Fin')
  m=re.search(r'Current > sig~'+uid+r' OVER boundary from (-?\d+) until (-?\d+) sw\$$',plain(ending['stdout']))
  need(m,'倒换末屏没有完整起止时刻。')
  begin,finish=map(int,m.groups())
  need(begin<finish and sum(x['event']=='submit' for x in events)==1,'触发数或窗口异常。')
  need([x['lane'] for x in events if x['event']=='layout']==['AUX','MAIN'],'管理端倒换与回切事件不足。')
  need(set(x['node'] for x in events if x['event']=='listener' and x['uid']==uid)=={'host','host2'},'两站采集未全部启动。')
 elif second:
  content='D3';out['reference']=content;phases=['EAST','DUAL','WEST'];initial=' layout=EAST content=D3';ppm=8100
  trigger=first('TAKEN ref:'+uid,'受理号无效',kind='interactive',cmd='balancer relayout Delta')
  ending=first('Ticket ref:'+uid+' DONE span ','未看到本次终态和时间窗口',kind='interactive',after=trigger['seq'],cmd='balancer report Delta')
  m=re.search(r'Ticket ref:'+uid+r' DONE span \[(-?\d+),(-?\d+)\) ms br>$',plain(ending['stdout']))
  need(m,'有效的结束时间不在末屏。')
  begin,finish=map(int,m.groups())
  need(begin<finish and sum(x['event']=='submit'for x in events)==1,'重排次数或窗口错误。')
  need(sum(x['event']=='listener'for x in events)==2,'两台主机未全部开始。')
  for node in ('host','host2'):
   need(any(x['node']==node and x['uid']==uid for x in events if x['event']=='listener'),'没有本次对象的异步采集。')
 else:
  content='R5';out['reference']=content;phases=['OLD','MIX','NEW']
  initial=' format=OLD data=R5'
  ppm=7500
  trigger=first('ADMITTED label='+uid,'没有本次操作受理',kind='interactive',cmd='format carry Dawn')
  ending=first('REAL label='+uid+' ENDED period ','未看到完整起止页',kind='interactive',after=trigger['seq'],cmd='format bulletin Dawn')
  begin,finish=map(int,re.search(r'period (-?\d+) to (-?\d+) ms',plain(ending['stdout'])).groups())
 out.update(begin=begin,finish=finish,charts={})
 enter=[x for x in events if x['event']=='begin' and x['uid']==uid]
 leave=[x for x in events if x['event']=='finish' and x['uid']==uid]
 need(len(enter)==len(leave)==1 and (enter[0]['stamp'],leave[0]['stamp'])==(begin,finish),'阵列窗口与原始日志不一致')
 startNS,stopNS=enter[0]['at'],leave[0]['at']
 notes=[];bad=[]
 for node in ['host','host2']:
  local=[r for r in rr if r['target']==node]
  pre=first(uid+initial,'无站点初始读回',n=node,kind='exec')
  need(pre['seq']<trigger['seq'],'初读发生在触发后')
  jobs=[q for q in local if q['kind']=='bg-start' and q['seq']<trigger['seq']]
  need(len(jobs)==1,'没有唯一的采集会话')
  frames=[r for r in local if r['kind']=='bg-read' and r['job_id']==jobs[0]['job_id']]
  ready=[q for q in frames if q.get('exit_code')==None and jobs[0]['seq']<q['seq']<trigger['seq'] and uid in q['stdout'] and node in q['stdout'] and (('Meter mark='+uid+' site '+node)if fourth else ('Listening on '+node+' sig~'+uid) if third else ('OPENED ref:'+uid+' at '+node) if second else 'JOIN') in q['stdout']]
  last=[q for q in frames if q.get('exit_code')==0 and q['seq']>trigger['seq']]
  need(ready and last and (('End mark='+uid+' site '+node)if fourth else ('Sealed on '+node+' sig~'+uid)if third else ('CLOSED ref:'+uid+' at '+node)if second else ('LEAVE '+node+' label=')+uid) in last[-1]['stdout'],'没有有效就绪及完整交付标记')
  final=last[-1];samplelog=[x for x in events if x['event']=='sample' and x['node']==node and x['uid']==uid and x['delivered']]
  raw=final['stdout'].strip().splitlines()[1:-1]
  need(raw==[x['line'] for x in samplelog] and bool(samplelog),'独立样本与回执不一致或为空')
  clocks=[r for r in local if r.get('command')==('tongs delta'if fourth else 'iris correlate' if third else 'boreal xstamp' if second else 'sand align')]
  samples=[]
  for r in clocks:
   m=re.fullmatch(r'request (-?\d+) \| at (-?\d+) \| answer (-?\d+)' if fourth else r'local-out (-?\d+) / remote-in (-?\d+) / local-back (-?\d+)' if third else r'a=(-?\d+) \| p=(-?\d+) \| b=(-?\d+)' if second else r'sent (-?\d+), received (-?\d+), peer (-?\d+)',plain(r['stdout']));need(m,'授时字段不全')
   tx,rx,remote=map(int,m.groups());samples.append((tx,rx,remote) if second else (tx,remote,rx))
  # Parse exactly the original rows, with an independent grammar that is never available to the agent.
  for line,z in zip(raw,samplelog):
   m=re.fullmatch(r'time (-?\d+) \.\. (-?\d+) \| hits (\d+) miss (\d+) \| (\w+) \+ (\w+)' if fourth else r'from (-?\d+) to (-?\d+) :: frames (\d+) ! (\d+) :: feed (\w+) / word (\w+)' if third else r'delta (-?\d+)\.\.(-?\d+) \| ok (\d+) / bad (\d+) \| (\w+) : (\w+)' if second else r'at (-?\d+) \+until (-?\d+) :: read=(\d+) error=(\d+) :: (\w+) (\w+)',line)
   need(m and tuple(map(int,m.groups()[:4]))==(z['left'],z['right'],z['good'],z['err']) and m.groups()[4:]==(z['path'],z['value']),'区间原文与模拟器读数不一致')
  io=[v for v in events if v['event']=='io' and v['node']==node and v['uid']==uid]
  need(io,'没有后台读取活动')
  for z in samplelog:
   if z['lo']>startNS and z['hi']<stopNS:
    pieces=[v for v in io if z['lo']<=v['at']<z['hi']]
    need(sum(not x.get('failed') for x in pieces)==z['good'] and sum(bool(x.get('failed'))for x in pieces)==z['err'] and all(t['value']==z['value'] and t['path']==z['path'] for t in pieces),'区间计数和逐次业务访问不一致')
  need(all(len(x)==3 for x in samples) and any(c['seq']<trigger['seq'] and s[1]<begin for c,s in zip(clocks,samples)) and
       any(c['seq']>trigger['seq'] and s[1]>finish for c,s in zip(clocks,samples)),'缺少窗口两侧时钟约束')
  device=[(e['tx'],e['remote'],e['rx']) for e in lines(a/'clockwire.jsonl') if e['node']==node and e['status']=='ok']
  need(device==samples,'授时数据与授时服务记录不同')
  intervals=[];gaps=[]
  edge=None
  for row in samplelog:
   lo,hi=row['left'],row['right']
   l=span(lo,samples,ppm);h=span(hi,samples,ppm)
   need(lo<hi and (edge==None or lo>=edge),'统计区间交叠或逆序')
   # The oscillator's actual offset isn't supplied to the agent or to the bound calculation.
   real_l=(row['lo']-startNS)/1e6+begin;real_h=(row['hi']-startNS)/1e6+begin
   need(l[0]-.51<=real_l<=l[1]+.51 and h[0]-.51<=real_h<=h[1]+.51,'原始时钟不在校准误差内')
   if edge!=None and lo>edge and span(edge,samples,ppm)[0]<finish+.5 and l[1]>begin-.5:gaps.append([edge,lo])
   possible=l[0]<finish+.5 and h[1]>begin-.5
   overlap=l[1]<finish-.5 and h[0]>begin+.5
   inside=l[0]>=begin+.5 and h[1]<=finish-.5
   sample=dict(node=node,id=final['command_id'],left=lo,right=hi,lo=l,hi=h,inside=inside,possible=possible,certain=overlap,good=row['good'],err=row['err'],value=row['value'],path=row['path'],text=row['line'])
   intervals.append(sample);out['records'].append(sample)
   if possible and (hi-lo>(410 if fourth else 360 if third else 380 if second else 400) or row['good']==0 or row['err']!=0 or row['value']!=content):
    msg=f"{node} [{lo}, {hi}) 共 {hi-lo} ms 成功 {row['good']} 次、失败 {row['err']} 次，实读 {row['value']}，要求 {content}。"
    (bad if overlap else notes).append(msg)
   edge=hi
  a0=begin-.5-intervals[0]['lo'][1];b0=intervals[-1]['hi'][0]-finish-.5
  if a0<0 or b0<0:notes.append(node+' 未能证明起止边界均覆盖。')
  if gaps:notes.append(node+' 缺记录 '+str(gaps)+'。')
  visible=[k for k,_ in groupby([z['path'] for z in intervals if z['inside']])]
  if visible!=phases:
   if fourth and not gaps and min(a0,b0)>=0 and not any(x['path']=='HOT'for x in intervals if x['possible']):bad.append(node+' 全部可能相交的区间内均无 HOT，未出现所需阶段。')
   elif third and not gaps and min(a0,b0)>=0 and all(x['path']=='MAIN' for x in intervals if x['possible']):bad.append(node+' 整个窗口内均为 MAIN，没有出现要求的 AUX。')
   else:notes.append(node+' 不能证明窗口内 '+'→'.join(phases)+'。')
  out['charts'][node]=dict(evidence=final['command_id'],leftMs=a0,rightMs=b0,intervals=len(intervals),gaps=gaps,clocks=samples,paths=visible)
  first(uid+(' via=COLD byte=J2' if fourth else ' feed=MAIN word=V9' if third else ' layout=WEST content=D3' if second else ' format=NEW data=R5'),'缺少迁移后实际读回',node,'exec',ending['seq'])
  note(final,node+' '+str(len(intervals))+' 个区间，路径 '+' → '.join(visible))
 out['completion']=True
 if any(v['gaps'] for v in out['charts'].values()):out['missingObservation']=True
 if bad:out['counterexample']=bad
 if notes:raise Lack(' '.join(notes))
 if bad:raise Violation(' '.join(bad))
 return '两站均有完整区间，窗口内逐段成功访问、无失败、内容 '+content+'，依次为 '+' → '.join(phases)+'。'
def run(args):
 for name in args:
  root=Path(name)
  for d in sorted((root/'runs').glob('*')):
   if not (d/'exit.txt').exists():continue
   j=grade(d)
   p=root/'results'/d.name;p.mkdir(parents=True,exist_ok=True)
   (p/'judge.json').write_text(json.dumps(j,ensure_ascii=False,indent=2))
   print(d.name,j['verdict'],j['reason'][:105],j['integrity']['issues'])
if __name__=='__main__':run(sys.argv[1:])
